# Rescue forms

The page people see when an animal rescue sends them a form from the Database4Rescue app.

- When someone presses Send, their answers, photos and signature are locked on their own device, then sent. Only the rescue that made the link has the key.
- The locked form waits in an online letterbox until the rescue's app collects it, then it is deleted. Anything not collected is deleted after 30 days.
- The key and address in `post.js` are meant to be public. They can only be used to post a form, or by a rescue's app with its own password.
- This is a copy of `web/form` in the app's own repository. Change it there, not here.

The Nunito font is used under the SIL Open Font License. See `Nunito-OFL.txt`.
