# Flow AI sign-in

Open ChatGPT in your desktop browser and return to Flow AI automatically. Requires Node.js 22 or newer. Run this on the computer where you read your books.

```sh
npx flowai-signin
```

The default reader is **https://flowai.shubhamsangle.com**. Keep the terminal open while you approve access in the browser. The helper exits after one matching return or ten minutes. If the browser does not open, run the command again with `--no-open` and open the printed link on the same computer.

## Self-hosted readers

Supply the HTTPS origin of a reader you trust with your ChatGPT plan access.

```sh
npx flowai-signin https://reader.example.org
```

The helper listens on `127.0.0.1:7199` and sends your browser back to the selected reader. The reader handles the token exchange. The helper saves no credentials. Keep the browser links private.

If port 7199 is busy, close the previous helper before retrying. Use the manual sign-in option on the reader if you cannot run Node.js locally.
