// Embeds token ids with an ONNX Runtime library linked in statically (equivalence.py): our minimal
// build, to compare it with the full library on the same texts. Not shipped.
//
// usage: embed <model.ort> < ids > vectors
// stdin: one text per line, its token ids separated by spaces. stdout: per text, the first
// token's row of last_hidden_state (the model pools by CLS), its numbers separated by spaces.
#include <onnxruntime_c_api.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const OrtApi *ort;

static void check(OrtStatus *s) {
  if (s) {
    fprintf(stderr, "onnxruntime: %s\n", ort->GetErrorMessage(s));
    exit(1);
  }
}

int main(int argc, char **argv) {
  if (argc != 2) {
    fprintf(stderr, "usage: embed <model.ort> < ids\n");
    return 2;
  }
  ort = OrtGetApiBase()->GetApi(ORT_API_VERSION);
  OrtEnv *env;
  check(ort->CreateEnv(ORT_LOGGING_LEVEL_WARNING, "embed", &env));
  OrtSessionOptions *opts;
  check(ort->CreateSessionOptions(&opts));
  check(ort->SetIntraOpNumThreads(opts, 1));
  OrtSession *session;
  check(ort->CreateSession(env, argv[1], opts, &session));
  OrtMemoryInfo *mem;
  check(ort->CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &mem));
  const char *in_names[] = {"input_ids", "attention_mask"};
  const char *out_names[] = {"last_hidden_state"};

  static char line[1 << 16];
  int64_t ids[4096], mask[4096];
  while (fgets(line, sizeof line, stdin)) {
    int64_t n = 0;
    for (char *p = strtok(line, " \n"); p && n < 4096; p = strtok(NULL, " \n")) {
      ids[n] = strtoll(p, NULL, 10);
      mask[n++] = 1;
    }
    if (n == 0) continue;
    int64_t shape[] = {1, n};
    OrtValue *in[2] = {NULL, NULL};
    check(ort->CreateTensorWithDataAsOrtValue(mem, ids, n * sizeof(int64_t), shape, 2,
                                              ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64, &in[0]));
    check(ort->CreateTensorWithDataAsOrtValue(mem, mask, n * sizeof(int64_t), shape, 2,
                                              ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64, &in[1]));
    OrtValue *out = NULL;
    check(ort->Run(session, NULL, in_names, (const OrtValue *const *)in, 2, out_names, 1, &out));
    OrtTensorTypeAndShapeInfo *info;
    check(ort->GetTensorTypeAndShape(out, &info));
    int64_t dims[3];
    check(ort->GetDimensions(info, dims, 3));
    ort->ReleaseTensorTypeAndShapeInfo(info);
    float *v;
    check(ort->GetTensorMutableData(out, (void **)&v));
    for (int64_t i = 0; i < dims[2]; i++) printf(i ? " %.9g" : "%.9g", v[i]);
    printf("\n");
    ort->ReleaseValue(out);
    ort->ReleaseValue(in[0]);
    ort->ReleaseValue(in[1]);
  }
  ort->ReleaseMemoryInfo(mem);
  ort->ReleaseSession(session);
  ort->ReleaseSessionOptions(opts);
  ort->ReleaseEnv(env);
  return 0;
}
