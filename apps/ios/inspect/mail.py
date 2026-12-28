"""Takes a test server's mails and sends none: python3 mail.py <port> <dir>. Each one's text goes to
<dir>/<address>/<number>.txt, which the driver's account tests read the codes and links from."""

import email
import email.policy
import itertools
import os
import socketserver
import sys

port, folder = int(sys.argv[1]), sys.argv[2]
numbers = itertools.count(1)


class Mail(socketserver.StreamRequestHandler):
    def say(self, line):
        self.wfile.write(line.encode() + b"\r\n")

    def handle(self):
        to = []
        self.say("220 test")
        while line := self.rfile.readline():
            said = line.decode(errors="replace").strip()
            word = said.upper()
            if word.startswith("RCPT TO:"):
                to.append(said[8:].strip().split(">")[0].lstrip("<").lower())
                self.say("250 ok")
            elif word == "DATA":
                self.say("354 go on")
                self.keep(to, self.data())
                to = []
                self.say("250 ok")
            elif word == "QUIT":
                self.say("221 bye")
                return
            else:
                self.say("250 ok")

    def data(self):
        lines = []
        while (line := self.rfile.readline()) and line != b".\r\n":
            lines.append(line[1:] if line.startswith(b".") else line)
        return b"".join(lines)

    def keep(self, to, data):
        text = email.message_from_bytes(data, policy=email.policy.default).get_body(("plain",))
        for address in to:
            at = os.path.join(folder, os.path.basename(address))
            os.makedirs(at, exist_ok=True)
            name = os.path.join(at, f"{next(numbers):06}")
            with open(name, "w", encoding="utf-8") as f:
                f.write(text.get_content() if text else "")
            # Whole once it has its name.
            os.rename(name, name + ".txt")


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


Server(("127.0.0.1", port), Mail).serve_forever()
