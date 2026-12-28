"""A stand-in for the model a person runs at home, for `model on`: its list has one model, and it
suggests the same steps for every task. `model fail` makes it say it's busy, `model slow` answers
after a while. No task leaves the runner, and there's no key.

  model.py <port> <file>    the file's word: on, slow or fail
"""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

STEPS = ["Look up the trains", "Book a room near the station, one that can be cancelled until the day before", "Pack the charger"]


class Model(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, {"data": [{"id": "small-model"}, {"id": "large-model"}]})

    def do_POST(self):
        self.rfile.read(int(self.headers.get("content-length", 0)))
        with open(sys.argv[2], encoding="utf-8") as f:
            how = f.read().strip()
        if how == "slow":
            time.sleep(20)
        if how == "fail":
            self.reply(503, {"error": {"message": "The model is still loading"}})
            return
        said = {"role": "assistant", "content": json.dumps({"steps": STEPS})}
        self.reply(200, {"choices": [{"finish_reason": "stop", "message": said}]})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Model).serve_forever()
