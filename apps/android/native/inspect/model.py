"""A stand-in for the model a person runs at home, for `model on`: its list has one model, and it
suggests the same steps for every task and gives the same answer to every question (another one to
those that ask for a change). `model fail` makes it say it's busy, `model slow` answers after a while. No task leaves the runner, and there's no key.

  model.py <port> <file>    the file's word: on, slow or fail
"""
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

STEPS = ["Look up the trains", "Book a room near the station, one that can be cancelled until the day before", "Pack the charger"]

# (In Markdown: the app shows it as it's written.)
ANSWER = {
    "answer": "**Two things first:** the tickets and the room. See [the timetable](https://example.com).",
    "tasks": ["t1", "t2"],
    "make": [
        {"title": "Compare the night trains", "list": None, "date": "2030-05-06", "note": "Leave after work on Friday, and be back on Monday before noon. A compartment for two if there is one, seats by the window if not."},
        {"title": "Ask Kim about the dog", "list": "l2", "date": None, "note": None},
        {"title": "Pack", "list": None, "date": None, "note": None},
    ],
}

# To a question with "Please change" in it: every kind of row, and one that isn't offered (t2, if it repeats).
CHANGES = {
    "answer": "Here is what I would change.",
    "tasks": [],
    "make": [],
    "change": [
        {"task": "t1", "title": "Book the night train there and back, with a compartment for two if there is one", "start": "2030-05-06 09:00", "deadline": "none", "priority": "high", "addTags": ["trip"], "removeTags": [], "list": "l2", "done": None},
        {"task": "t2", "title": None, "start": "2030-05-07", "deadline": None, "priority": "low", "addTags": [], "removeTags": [], "list": None, "done": True},
        {"task": "t3", "title": None, "start": "2030-05-08", "deadline": None, "priority": None, "addTags": [], "removeTags": [], "list": None, "done": True},
    ],
}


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
        asked = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
        with open(sys.argv[2], encoding="utf-8") as f:
            how = f.read().strip()
        if how == "slow":
            time.sleep(20)
        if how == "fail":
            self.reply(503, {"error": {"message": "The model is still loading"}})
            return
        wants = asked["response_format"]["json_schema"]["schema"]["properties"]
        changes = "Please change" in json.dumps(asked["messages"][-1])
        answer = {"steps": STEPS} if "steps" in wants else CHANGES if changes else ANSWER
        said = {"role": "assistant", "content": json.dumps(answer)}
        self.reply(200, {"choices": [{"finish_reason": "stop", "message": said}]})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Model).serve_forever()
