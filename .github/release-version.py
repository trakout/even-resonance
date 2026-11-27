"""Select a stable SemVer tag, reusing the tag if this Actions run is retried."""

import json
import os
import re
import sys

tag_pattern = re.compile(r"v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", re.ASCII)


def select(releases, bump, marker):
    index = {"major": 0, "minor": 1, "patch": 2}[bump]
    versions = []
    owned = None
    drafts = set()
    for release in releases:
        match = tag_pattern.fullmatch(release["tag_name"])
        if not match or release["prerelease"]:
            continue
        if marker in (release.get("body") or "").splitlines():
            owned = release
        if release["draft"]:
            drafts.add(release["tag_name"])
        else:
            versions.append(tuple(map(int, match.groups())))
    if owned:
        tag = owned["tag_name"]
        if owned["draft"] and versions and tuple(map(int, tag[1:].split("."))) < max(versions):
            sys.exit(f"{tag} has been superseded. Start a new release run.")
        return tag, "draft" if owned["draft"] else "published"
    tag = "v0.1.0"
    if versions:
        version = list(max(versions))
        version[index] += 1
        version[index + 1 :] = [0] * (2 - index)
        tag = "v" + ".".join(map(str, version))
    if tag in drafts:
        sys.exit(f"{tag} is reserved by a different draft release.")
    return tag, "new"


if __name__ == "__main__":
    pages = json.load(sys.stdin)
    marker = f"<!-- resonance-release-run:{os.environ['GITHUB_RUN_ID']} -->"
    tag, state = select((r for page in pages for r in page), os.environ["BUMP"], marker)
    print(f"tag={tag}\nstate={state}")
