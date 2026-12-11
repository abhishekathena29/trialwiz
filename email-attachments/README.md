# Approval email attachments

Files here are attached to the "your account is approved" email sent by `api/notify-approval.ts`.
They are bundled with that server function (see `vercel.json`) and are **not** served on the website.

- `all/` — attached for every approved provider
- `pi/`, `trialDoctor/`, `coordinator/` — attached only for that account type

PDFs work best. Keep each file under 10 MB (larger files are skipped) and the total under ~25 MB.
