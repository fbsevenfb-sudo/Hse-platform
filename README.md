# HSE Workstation

A personal HSE workspace focused on daily operational support and professional development.

## Initial scope

- Daily HSE planning and work log
- Field inspection preparation and finding follow-up
- Risk assessment support
- Incident and near-miss reporting
- HSE learning and competency development
- Trusted knowledge and reference library
- Authenticated HSE AI assistant with text and image input

## Technology

- Next.js App Router + TypeScript
- Supabase Auth and database
- Vercel deployment target
- Google Gemini Developer API (free tier configuration only)

## Local development

```bash
npm install
npm run dev
```

## Environment

Required Supabase variables:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

AI variables:

- `GEMINI_API_KEY` — server-side secret from Google AI Studio; never use a `NEXT_PUBLIC_` prefix
- `HSE_AI_MODEL` — optional exact Gemini model ID; defaults to `gemini-3.5-flash-lite`

For a strictly free setup, use the Gemini API free tier and do not link a billing account or enable paid usage. Requests stop when the provider's free quota is reached; the application does not automatically fall back to a paid model. Free-tier requests may be used by Google to improve products, so do not submit confidential workplace records, personal data, identifiable photos, or restricted company documents. Review Google's current terms and limits before production use.

The assistant UI and server route are prepared, but replies require a Gemini API key to be configured in the deployment environment. ChatGPT subscriptions do not include API usage.

Never expose a Supabase service-role/secret key or an AI provider key in browser code.

## Safety and AI principles

AI features are decision support, not a substitute for competent HSE personnel, field verification, calibrated instruments, or applicable legal requirements. AI-generated findings, risk assessments, reports, and procedures are drafts requiring review and approval. Do not invent legal clauses, standards references, measurements, or source citations.

Image analysis is preliminary visual assistance only. It cannot verify gas concentrations, noise levels, exposure, hidden hazards, or site conditions that are not visible.

## Deployment

Connect this repository to Vercel with the Next.js preset and root directory `./`. Keep the required Supabase variables configured. Add `GEMINI_API_KEY` and optionally `HSE_AI_MODEL` only after creating a free-tier key in Google AI Studio. Do not add billing details or upgrade the project for this free-only phase.
