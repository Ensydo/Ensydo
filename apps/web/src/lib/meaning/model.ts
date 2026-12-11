/**
 * The embedding model search by meaning runs on the device (n232y15P; picked in 56yL9sRm):
 * Granite Embedding 97M multilingual r2 (IBM, Apache-2.0), int8 ONNX on ONNX Runtime's WASM
 * backend. Its files aren't in the app: the app downloads them from where its server says
 * (`InstanceInfo.models`, wDz2u6d2), stored gzipped and named by the SHA-256 of what they hold
 * (`<base>/<sha256>.gz`), and checks that hash before keeping them. A new model is a new entry
 * here and a new `id`: indexes made with another id are dropped and made again.
 */
export interface ModelFile {
  /** What it is to the code */
  role: 'model' | 'tokenizer' | 'tokenizerConfig';
  /** SHA-256 (hex) of the file unpacked */
  sha256: string;
  /** Bytes unpacked */
  size: number;
  /** Bytes as downloaded (gzipped) */
  download: number;
}

interface EmbeddingModel {
  id: string;
  name: string;
  dims: number;
  /** Tokens per text at most (longer ones are cut) */
  maxTokens: number;
  /** Pooling of the last hidden state: the first token's (CLS) */
  pooling: 'cls';
  files: ModelFile[];
}

export const MODEL: EmbeddingModel = {
  id: 'granite-97m-multilingual-r2-q8',
  name: 'Granite Embedding 97M multilingual r2',
  dims: 384,
  maxTokens: 256,
  pooling: 'cls',
  files: [
    {
      role: 'model',
      // ibm-granite/granite-embedding-97m-multilingual-r2 onnx/model_quint8_avx2.onnx
      sha256: 'a6022dd8220ea6f6595562a1328ee216f4a94faa55362f2f4747c80f1e78772e',
      size: 98_247_878,
      download: 70_435_902,
    },
    {
      role: 'tokenizer',
      sha256: '4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f',
      size: 25_301_672,
      download: 3_922_734,
    },
    {
      role: 'tokenizerConfig',
      sha256: '6ed69389e30a8ecabfce2f9ebcdf0c908b34056f24d994340f2f216521c057d5',
      size: 12_860,
      download: 882,
    },
  ],
};

/**
 * The Cache Storage cache the model's files (and ONNX Runtime's WASM) are kept in: outlives app
 * versions, the service worker keeps it when it tidies (names are hashes, so they never go stale).
 */
export const MODEL_CACHE = 'ensydo-model';

/** What a download of the model takes, in bytes */
export const downloadSize = (model: EmbeddingModel = MODEL) =>
  model.files.reduce((n, f) => n + f.download, 0);

/** Where a file of the model is, below the base the server names */
export const fileUrl = (base: string, file: ModelFile) =>
  `${base.replace(/\/+$/, '')}/${file.sha256}.gz`;
