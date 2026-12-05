#!/usr/bin/env python3
"""
scripts/ci/mirror-pages-to-r2.py
@why Copies the assembled Pages site (root build plus test/ build) to the Cloudflare R2 mirror after each deploy
@deps boto3; env R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET (optional MIRROR_PREFIX)
@notes Uploads only files whose MD5 differs from the stored ETag, never deletes, skips .br and .gz files. Exits 0 on partial failure so a mirror problem never blocks the deploy.
"""
import hashlib
import mimetypes
import os
import sys
from concurrent.futures import ThreadPoolExecutor

import boto3
from botocore.config import Config

SITE = sys.argv[1] if len(sys.argv) > 1 else "/tmp/site"
PREFIX = os.environ.get("MIRROR_PREFIX", "pages/EG-Maps/")
BUCKET = os.environ["R2_BUCKET"]

s3 = boto3.client(
    "s3",
    endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
    aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
    aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
    region_name="auto",
    config=Config(retries={"max_attempts": 5, "mode": "standard"}, max_pool_connections=16),
)


def md5(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


remote = {}
for page in s3.get_paginator("list_objects_v2").paginate(Bucket=BUCKET, Prefix=PREFIX):
    for obj in page.get("Contents", []):
        remote[obj["Key"]] = obj["ETag"].strip('"')

local = []
for root, _dirs, files in os.walk(SITE):
    for name in files:
        if name.endswith((".br", ".gz")):
            continue
        full = os.path.join(root, name)
        local.append((PREFIX + os.path.relpath(full, SITE).replace(os.sep, "/"), full))

todo = [(k, p) for k, p in local if remote.get(k) != md5(p)]
print(f"local {len(local)} files, remote {len(remote)} objects, changed {len(todo)}")


def put(item):
    key, path = item
    ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
    try:
        s3.upload_file(path, BUCKET, key, ExtraArgs={"ContentType": ctype})
        return None
    except Exception as exc:  # report and keep going
        return f"{key}: {type(exc).__name__}"


with ThreadPoolExecutor(max_workers=8) as pool:
    errors = [e for e in pool.map(put, todo) if e]

print(f"uploaded {len(todo) - len(errors)}, failed {len(errors)}")
for e in errors[:20]:
    print("FAILED", e)
if errors:
    print("::warning::R2 mirror finished with failures; the Pages deploy is unaffected")
