#!/usr/bin/env bash
set -euo pipefail

# ---------------------------------------------------------------------------
# The ONE command someone actually runs on a fresh VPS:
#
#   curl -fsSL https://raw.githubusercontent.com/<owner>/<repo>/main/bootstrap.sh | sudo bash
#
# This file is NOT versioned with releases -- it lives at a fixed URL and is
# always "current", so it can safely just be "download whatever the latest
# release is, then hand off to the real installer that shipped inside it."
# Keeping this script tiny and stable means it basically never needs to
# change, even as the app and the real installer evolve.
# ---------------------------------------------------------------------------

REPO_OWNER="${NMS_REPO_OWNER:-thtnstpdby-amoron}"
REPO_NAME="${NMS_REPO_NAME:-network-management-system}"

if [[ $EUID -ne 0 ]]; then
    echo "Run this as root (sudo bash, or pipe into sudo bash)." >&2
    exit 1
fi

if [[ -z "$REPO_OWNER" ]]; then
    read -rp "GitHub username/org that owns the release repo: " REPO_OWNER
fi

read -rsp "GitHub token (needs read access to the private repo's releases): " GITHUB_TOKEN
echo

WORK_DIR=$(mktemp -d)
echo "Fetching latest release info..."

RELEASE_JSON=$(curl -fsSL \
    -H "Authorization: token ${GITHUB_TOKEN}" \
    -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest")

DOWNLOAD_URL=$(echo "$RELEASE_JSON" | grep -o '"url": *"[^"]*releases/assets/[0-9]*"' | head -1 | sed 's/.*"\(https[^"]*\)"/\1/')
RELEASE_TAG=$(echo "$RELEASE_JSON" | grep -o '"tag_name": *"[^"]*"' | head -1 | sed 's/.*"tag_name": *"\([^"]*\)"/\1/')

if [[ -z "$DOWNLOAD_URL" ]]; then
    echo "Could not find a release tarball. Check the repo name/token and that a release exists." >&2
    exit 1
fi

echo "Downloading ${RELEASE_TAG}..."
curl -fsSL \
    -H "Authorization: token ${GITHUB_TOKEN}" \
    -H "Accept: application/octet-stream" \
    -o "$WORK_DIR/release.tar.gz" "$DOWNLOAD_URL"

echo "Extracting release..."
tar -xzf "$WORK_DIR/release.tar.gz" -C "$WORK_DIR"

echo "Handing off to the installer..."
export NMS_REPO_OWNER="$REPO_OWNER"
export NMS_REPO_NAME="$REPO_NAME"
export NMS_GITHUB_TOKEN="$GITHUB_TOKEN"
export NMS_RELEASE_TAG="$RELEASE_TAG"
export NMS_SOURCE_DIR="$WORK_DIR/nms"

bash "$WORK_DIR/nms/installer/install.sh"
