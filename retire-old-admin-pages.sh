#!/usr/bin/env bash
# Removes the admin pages that belonged to the tutor era. Run it from the repo root AFTER you have
# unzipped admin-rework.zip over the repo. Nothing in the database is touched, and the old pages stay
# in your git history if you ever want them back.
set -e

for dir in \
  app/admin/applications \
  app/admin/enrollments \
  app/admin/tutor-compliance \
  app/admin/course-requests \
  app/admin/content-review \
  app/admin/withdrawals \
  app/admin/ledger
do
  if [ -d "$dir" ]; then
    git rm -r -q "$dir" 2>/dev/null || rm -rf "$dir"
    echo "removed $dir"
  fi
done

# helper used only by the old enrollments page
[ -f app/admin/mark-paid-button.js ] && { git rm -q app/admin/mark-paid-button.js 2>/dev/null || rm -f app/admin/mark-paid-button.js; echo "removed app/admin/mark-paid-button.js"; }

echo "Done. Now run your usual build and deploy."
