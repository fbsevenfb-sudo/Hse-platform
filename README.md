# HSE Workstation

A personal HSE workspace focused on daily operational support and professional development.

## Initial scope

- Daily HSE planning and work log
- Field inspection preparation and finding follow-up
- Risk assessment support
- Incident and near-miss reporting
- HSE learning and competency development
- Trusted knowledge and reference library
- HSE AI assistant foundation with authenticated server-side model access

## Technology

- Next.js App Router + TypeScript
- Supabase Auth and database
- Vercel deployment target

## Local development

```bash
npm install
npm run dev
```

## Environment

Required Supabase variables:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

Optional AI variables (leave unset until an AI provider and any associated cost are explicitly approved):

- `OPENAI_API_KEY` — server-side secret only; never use a `NEXT_PUBLIC_` prefix
- `HSE_AI_MODEL` — exact model identifier enabled for the API key

The assistant UI is available without these AI variables, but model replies remain disabled until they are configured. ChatGPT subscriptions do not include API usage; API billing is separate. Do not add a paid key or enable paid usage without explicit approval.

Never expose a Supabase service-role/secret key or an AI provider key in browser code.

## Safety and AI principles

AI features are decision support, not a substitute for competent HSE personnel, field verification, calibrated instruments, or applicable legal requirements. AI-generated findings, risk assessments, reports, and procedures are drafts requiring review and approval. Do not invent legal clauses, standards references, measurements, or source citations.

## Deployment

Connect this repository to Vercel with the Next.js preset and root directory `./`. Add only the required Supabase variables first. Add AI variables only after the provider, model, cost, and usage limits are reviewed and approved.
