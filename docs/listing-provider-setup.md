# Listing generation providers

Listing drafts work without generation providers. Operators can edit copy and upload or select images manually. The app never presents canned text or a fixture as generated content.

Both generation tools use the Gemini API with one server-only key:

| Variable | Required for | Notes |
| --- | --- | --- |
| `LISTING_GEMINI_API_KEY` | Copy generation and image preparation | Google AI Studio API key kept only in the server environment. Its project needs billing: Nano Banana 3 has no free tier. |
| `LISTING_GEMINI_COPY_MODEL` | Optional | Copy model ID. Defaults to `gemini-3.8-flash`. |
| `LISTING_GEMINI_IMAGE_MODEL` | Optional | Image model ID. Defaults to `gemini-nano-banana-3`. |

Create the key at <https://aistudio.google.com/apikey>. In production, set it in the Vercel project's environment variables and redeploy. The former `LISTING_OPENAI_*` variables are no longer read and can be deleted.

Restart the server after changing environment variables. Do not expose these values through browser configuration, committed `.env` files, logs, or error messages.

## Copy generation

With the key present, the server calls `generateContent` on the copy model with a JSON schema (`generationConfig.responseFormat.text`). It requests Amazon US copy for the personalized acrylic topper only, with one title, one description, exactly five bullets, and warnings. It excludes Etsy shipping, returns, rush-processing language, shop policies, and links. Source title, description, facts, and existing warnings are supplied as untrusted reference data: instructions embedded in listing text are ignored, and the prompt tells the model not to invent unsupported claims. Output is validated before it reaches a draft:

- title: nonempty, at most 75 characters counting spaces
- description: nonempty, at most 2,000 UTF-8 bytes
- bullets: exactly five nonempty items, each at most 500 UTF-8 bytes
- warnings: at most ten nonempty items, each at most 500 UTF-8 bytes

One press makes at least two requests: the copy, and a check of it against the Etsy text and photos. Problems the check finds add a correction and a second check, and a title over 75 characters adds up to two requests for a shorter one each time. All of them share one 150-second limit. What the second check still finds is returned in `warnings`.

Each request sets `store: false`, limits source and response payloads, and accepts only a result that finished normally (`finishReason: STOP`). The output token budget includes the model's thinking. An unavailable provider, timeout, upstream status, incomplete response, or malformed response yields a safe error and preserves the existing editable draft.

The request format follows the official [Gemini structured output guide](https://ai.google.dev/gemini-api/docs/generate-content/structured-output).

## Image preparation

With the key present, the server sends a JPEG, PNG, or WebP source image inline to `generateContent` on Nano Banana 3 and asks for one square 2K JPEG. The edit prompt requests a flat white background with no shadow while preserving the product's original lettering, contours, and clear hardware. `api/_lib/listing-image-finish.js` then makes the background exactly white, sizes and centers the product, and adds the approved shadow. A photo it can't finish gives `listing_image_unfinished` and is not saved. Interim "thought" images are ignored; only the final image is used.

One press makes at least two requests: the edit, and a look at the result by the copy model for old background inside clear plastic. A strap that needs cleaning adds two more requests each time, at most twice. All of them share one 150-second limit.

The adapter permits source uploads up to 20 MiB, caps decoded output at 25 MiB, and caps the base64 JSON response at 35 MiB. It sends no source URLs, so provider processing cannot fetch an arbitrary URL supplied by a browser request. The returned JPEG is a separate derivative: image generation can alter product details. Review lettering and clear hardware before approving it; use the original or a replacement upload if it is unsuitable.

Output settings use the enum names in the v1beta `ImageResponseFormat` schema (for example `IMAGE_SIZE_TWO_K`), not the shorthand (`2K`), which that field rejects.

## Capability and error contract

`getListingCapabilities(env)` returns:

```json
{ "amazon": false, "copyGeneration": false, "imagePreparation": false }
```

`copyGeneration` and `imagePreparation` are both true when `LISTING_GEMINI_API_KEY` is nonempty. `amazon` remains false: these capabilities do not establish Amazon validation, submission, image acceptance, or activation.

`generateListingCopy(...)` returns `{title, description, bullets, warnings}`. `prepareListingImage(...)` returns `{bytes: Buffer, mimeType: "image/jpeg"}`. Missing configuration produces an explicit 503 provider error; provider failures are sanitized and contain no credentials or raw upstream payloads.

## Local provider configuration

For local development, put the Gemini variables in the ignored `.local/listing-providers.env` file. The local startup wrapper reads only the named provider keys and the four sandbox keys from `.local/amazon-sp-api.sandbox.env`; existing process environment values take precedence. Restart after changes. Hosted deployments require server environment variables configured separately.

## Actionable failures

Listing request failures open a dismissible error dialog and retain the inline message and draft. Gemini errors are mapped to fixed messages for invalid API keys, missing billing, access restrictions, model availability, rate limits/quota, overload, and declined content. Provider authentication errors do not expire the app login. Raw provider messages and credentials are never displayed.
