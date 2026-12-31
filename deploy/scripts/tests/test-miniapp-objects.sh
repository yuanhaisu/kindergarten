#!/usr/bin/env bash
# Pin the complete policy. No cloud account, environment value or file outside the repository is needed.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
policy="$here/../../config/miniapp-objects.ram.json.tmpl"

# Fail on broader access, missing dedicated uploads, or extra policy statements.
jq -es '
  length == 1 and .[0] == {
    Version: "1",
    Statement: [{
      Effect: "Allow",
      Action: ["oss:GetObject", "oss:PutObject"],
      Resource: ["acs:oss:*:*:${OSS_BUCKET}/uploads/*", "acs:oss:*:*:${OSS_BUCKET}/private/uploads/*"],
      Condition: {Bool: {"acs:SecureTransport": ["true"]}}
    }]
  }
' "$policy" >/dev/null
