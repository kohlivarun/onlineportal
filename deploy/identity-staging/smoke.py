#!/usr/bin/env python3
"""Exercise the private Classroom staging preview with a synthetic learner."""

import json
import secrets
import time
from http.cookiejar import CookieJar
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import HTTPCookieProcessor, Request, build_opener, urlopen

APP = "http://127.0.0.1:18140"
MAIL = "http://127.0.0.1:18141"
API = "/api/v1/auth/"
BROWSER = build_opener(HTTPCookieProcessor(CookieJar()))


def visit(path, expected, method="GET", body=None, *, origin=APP):
    request = Request(
        APP + path,
        method=method,
        headers={"Origin": origin, **({"Content-Type": "application/json"} if body is not None else {})},
        data=json.dumps(body).encode() if body is not None else None,
    )
    try:
        response = BROWSER.open(request, timeout=8)
    except HTTPError as error:
        response = error
    with response:
        if response.status != expected:
            raise AssertionError(f"{method} {path}: expected HTTP {expected}, got {response.status}")
        content = response.read()
        return json.loads(content) if response.headers.get_content_type() == "application/json" else content


def mail_token(email, purpose):
    for _ in range(24):
        with urlopen(MAIL + "/api/v1/messages?limit=50", timeout=5) as response:
            messages = json.load(response)["messages"]
        for message in messages:
            if not any(recipient["Address"] == email for recipient in message.get("To", [])):
                continue
            with urlopen(MAIL + "/api/v1/message/" + message["ID"], timeout=5) as response:
                detail = json.load(response)
            for line in detail.get("Text", "").splitlines():
                parsed = urlsplit(line.strip())
                if f"{parsed.scheme}://{parsed.netloc}" == APP and parsed.path == "/sign-in":
                    fragment = parse_qs(parsed.fragment)
                    if purpose in fragment:
                        return fragment[purpose][0]
        time.sleep(0.5)
    raise AssertionError(f"Staging {purpose} email was not received")


def main():
    visit("/health/live", 200)
    assert visit("/health/ready", 200) == {"status": "ready"}
    assert b"Coding Blocks Classroom" in visit("/", 200)
    flags = visit(API + "options", 200)
    assert flags["local"] and flags["email"]
    visit(API + "me", 401)

    email = "smoke-" + secrets.token_hex(6) + "@example.test"
    password = secrets.token_urlsafe(30)
    replacement = secrets.token_urlsafe(30)

    visit(API + "register", 403, "POST", {"email": email}, origin="https://other.example.test")
    visit(API + "register", 202, "POST", {"email": email})
    token = mail_token(email, "signup")
    verified = visit(API + "verify", 201, "POST", {
        "token": token, "displayName": "Staging smoke learner", "password": password,
    })
    assert verified["role"] == "STUDENT"
    assert visit(API + "me", 200)["id"] == verified["id"]
    visit("/api/v1/admin/session", 403)
    visit(API + "verify", 400, "POST", {
        "token": token, "displayName": "Staging smoke learner", "password": password,
    })

    visit(API + "reset", 202, "POST", {"email": email})
    visit(API + "reset/confirm", 204, "POST", {"token": mail_token(email, "reset"), "password": replacement})
    visit(API + "me", 401)
    visit(API + "login", 401, "POST", {"email": email, "password": password})
    visit(API + "login", 200, "POST", {"email": email, "password": replacement})
    visit(API + "logout", 204, "POST")
    visit(API + "me", 401)

    print("Staging checks passed: homepage, SMTP signup/reset, session revocation, learner permissions and sign-out.")
    print("Google enabled:", flags["google"], "| OneAuth enabled:", flags["oneauth"])


if __name__ == "__main__":
    main()
