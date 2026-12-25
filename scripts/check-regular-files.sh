#!/bin/sh
# check-regular-files.sh — fail unless git has every given path as a regular file.
#
# The reviews of zizmor.yml compare files with the base branch. For a symbolic link
# git compares the name it points to, while npm, pip and the reviews read the file
# behind it. So these files must have mode 100644: no link, submodule or directory.
#
# Usage: sh scripts/check-regular-files.sh <file>...

set -eu

if [ "$#" -eq 0 ]; then
  echo "Usage: scripts/check-regular-files.sh <file>..." >&2
  exit 2
fi

status=0
for file; do
  found=$(git --literal-pathspecs ls-files --format='%(objectmode) %(path)' -- "$file")
  if [ "$found" != "100644 $file" ]; then
    echo "❌ $file must be a regular file (mode 100644), and git has: ${found:-nothing}"
    status=1
  fi
done
exit "$status"
