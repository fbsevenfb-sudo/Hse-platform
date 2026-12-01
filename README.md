# HSE Workstation

A personal HSE workspace focused on daily operational support and professional development.

## Initial scope

- Daily HSE planning and work log
- Field inspection preparation and finding follow-up
- Risk assessment support
- Incident and near-miss reporting
- HSE learning and competency development
- Trusted knowledge and reference library

## Technology

- Next.js App Router + TypeScript
- Supabase foundation (existing project)
- Vercel deployment target

## Local development

```bash
npm install
npm run dev
```

## Environment

Supabase integration will be enabled after the project secrets are configured:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or the current Supabase publishable key)

Never expose a Supabase service-role or secret key in browser code.

## Safety and AI principles

AI features must cite their sources, distinguish regulations from guidance and company procedures, and remain decision support. A qualified person must review safety-critical outputs. Do not use AI image analysis as a substitute for calibrated instruments or field verification.

## Deployment

Import this repository into Vercel with the Next.js preset and root directory `./`. Do not add environment variables until the corresponding integration is configured.
