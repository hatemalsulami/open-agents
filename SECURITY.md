# Security

OpenAgent drives a browser that is signed in to your accounts, so security reports are taken seriously.

## Reporting a problem

Please do not open a public issue for a vulnerability. Use GitHub's private reporting instead: on this repository, go to **Security → Report a vulnerability**. Include what you did, what happened, and the Chrome and OpenAgent versions.

## What counts

- An app reaching the network, or reading a source it did not declare.
- A boost's script running without the person pressing Allow, or after its script changed without a new Allow.
- An app or agent acting on a site (posting, sending, buying, deleting) without the person's yes.
- The agent typing into a password field.
- The connector answering anything other than this machine, or a page that is not the extension.
- A site's sign-in (cookies, tokens, headers) being stored, shown to the model, or sent anywhere.
- A file added from someone else (an app, a boost, a backup) running anything before the person allows it.

## Known limits

- Page content is treated as data, not instructions, but prompt injection cannot be ruled out. Do not leave an agent unattended on sensitive signed-in sessions.
- A boost with a script that you have allowed runs on the real site as you. Read the code before allowing one from someone else.
