# React + TypeScript + Vite

## Access requests

The sign-in screen sends visitor names and email addresses to Cruza at
`flywithcruza@gmail.com`. The notification's Reply-To is the visitor's address.
Cruza can approve the email manually in Manage access.

Before releasing the frontend, set `RESEND_API_KEY` and
`ACCESS_REQUEST_FROM_EMAIL` as Supabase Edge Function secrets. Use a
sending-only Resend key and a sender on a verified domain. Deploy
`request-access` to the same Supabase project used by the frontend with
`supabase functions deploy request-access --project-ref <project-ref>`.
The function accepts requests before sign-in and sends to a fixed recipient.
Submit a request from the deployed sign-in page and confirm it arrives in Cruza's inbox.

## Saved reference points

Signed-in users sync reference locations and points through the private
`public.reference_point_stores` Supabase table. Apply the corresponding migration
before deploying the frontend. RLS restricts reads and writes to the owning,
approved account. Updates compare revisions and merge local point changes into
the latest cloud copy, preserving independent edits and remote deletions.

The app refreshes on window focus, reconnection, and every 30 seconds while
visible. Account-specific browser caches retain failed uploads for retry. Sync
errors are shown in the saved-reference panel, with a manual retry button.

To recover points saved by earlier versions, sign in on the original browser,
open **Fly your Numbers → Saved reference points**, and select **Import browser
points to my account**. Wait for **Reference points synced to your account**.
Then open or refresh the app on other devices using the same account. Import
merges with account points and leaves the original browser data intact. It is
explicit because the old browser data did not record which account owned it.

Run `npm run test:reference-points` for synchronization, import, offline recovery,
concurrent update, deletion, and account-isolation regression tests.

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
