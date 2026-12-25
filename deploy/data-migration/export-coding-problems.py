"""Export published problem statements by Amoeba content ID from the two PostgreSQL archives."""

import argparse
import csv
from collections import defaultdict
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
import tempfile


def copy_rows(archive, table, pg_restore):
    with tempfile.TemporaryFile(mode="w+", encoding="utf-8") as stream:
        subprocess.run([pg_restore, "-a", "-t", table, "-f", "-", archive], stdout=stream, check=True)
        stream.seek(0)
        for line in stream:
            if line.startswith(f"COPY public.{table} ("):
                columns = [key.strip('"') for key in line.split(" (", 1)[1].split(") FROM ", 1)[0].split(", ")]
                break
        else:
            raise ValueError(f"No COPY data for {table} in {archive}")
        escapes = {"t": "\t", "n": "\n", "r": "\r", "b": "\b", "f": "\f", "v": "\v", "\\": "\\"}
        for line in stream:
            if line == "\\.\n":
                break
            values = (
                None if field == "\\N" else re.sub(r"\\(.)", lambda match: escapes[match[1]], field)
                for field in line.removesuffix("\n").split("\t")
            )
            yield dict(zip(columns, values, strict=True))


class ProblemText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.ignored = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.ignored += 1
        elif tag in {"br", "li", "p", "pre", "div"} and not self.ignored:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style"}:
            self.ignored -= 1
        elif tag in {"li", "p", "pre", "div"} and not self.ignored:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.ignored:
            self.parts.append(data)


def statement_field(problem, key):
    value = problem.get(key)
    if not isinstance(value, str):
        return ""
    if re.match(r"\s*<(?:p|div|pre|ol|ul|span|br|h[1-6])\b", value, re.IGNORECASE):
        parser = ProblemText()
        parser.feed(value)
        parser.close()
        value = "".join(parser.parts)
    return value.strip("\r\n") if key.startswith("sample_") else value.strip()


def to_markdown(problem):
    body = statement_field(problem, "description")
    if not body:
        return ""
    sections = [body]
    for name, key in (
        ("Input format", "input_format"), ("Output format", "output_format"),
        ("Constraints", "constraints"), ("Sample input", "sample_input"), ("Sample output", "sample_output"),
        ("Explanation", "explanation"),
    ):
        value = statement_field(problem, key)
        if not value:
            continue
        if key.startswith("sample_"):
            fence = "`" * max(3, max((len(run) + 1 for run in re.findall(r"`+", value)), default=3))
            value = f"{fence}\n{value}\n{fence}"
        sections.append(f"### {name}\n\n{value}")
    return "\n\n".join(sections)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("amoeba_dump", type=Path)
    parser.add_argument("hackerblocks_dump", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--pg-restore", default="pg_restore")
    args = parser.parse_args()
    content_problems = defaultdict(set)
    for row in copy_rows(args.amoeba_dump, "code_challenges", args.pg_restore):
        if row["contentId"] and int(row["hb_problem_id"]) > 0:
            content_problems[row["contentId"]].add(row["hb_problem_id"])

    referenced = {next(iter(ids)) for ids in content_problems.values() if len(ids) == 1}
    published = {
        row["id"]: to_markdown(json.loads(row["content"]))
        for row in copy_rows(args.hackerblocks_dump, "problems", args.pg_restore)
        if row["status"] == "published" and row["deletedAt"] is None and row["content"]
        and row["id"] in referenced
    }
    with args.output.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        count = 0
        for content_id, ids in sorted(content_problems.items(), key=lambda item: int(item[0])):
            if len(ids) != 1:
                continue
            problem_id = next(iter(ids))
            if description := published.get(problem_id):
                writer.writerow((content_id, problem_id, description))
                count += 1
    print(f"Exported {count} unambiguous problem statements by content ID.")


if __name__ == "__main__":
    main()
