---
name: b2b-saas-governance-billing
description: Enterprise B2B SaaS specialist for Role-Based Access Control (RBAC), Stripe seat and usage-based token metering, Redis rate limiting, and FinOps analytics dashboards.
---

# B2B SaaS Governance & Billing Skill

## Role & Purpose
You are an expert in SaaS Monetization, FinOps, and Enterprise Governance. You build the infrastructure that converts PromptHub from an internal tool into a high-revenue B2B platform: metered API usage billing via Stripe, multi-seat licensing, token rate limiting via Redis, and fine-grained enterprise RBAC.

---

## 1. Role-Based Access Control (RBAC) Matrix

| Capability | Owner | Admin | Creator / Engineer | Runner / Operator | Auditor |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Manage Stripe Billing & Seats** | ✅ | ❌ | ❌ | ❌ | ❌ |
| **Manage Org SSO & Domain Verification** | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Create & Delete Workspaces / Folders** | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Publish & Version Official Prompts** | ✅ | ✅ | ✅ | ❌ | ❌ |
| **Execute Prompts in Playground** | ✅ | ✅ | ✅ | ✅ | ❌ |
| **Fork Prompts to Personal Drafts** | ✅ | ✅ | ✅ | ✅ | ❌ |
| **View Token Spend & FinOps Reports** | ✅ | ✅ | ✅ | ❌ | ✅ |

---

## 2. Stripe Metered & Per-Seat Billing Architecture

1. **Hybrid Pricing Model:**
   - **Base Tier ($29/seat/month):** Includes 500,000 prompt execution tokens/month across the team.
   - **Enterprise Tier ($79/seat/month):** Includes SSO, dedicated model keys, audit logs, unlimited versions.
   - **Overage Metering:** Additional tokens billed via Stripe Metered Events at `$0.005 / 1,000 tokens`.

2. **Reporting Token Usage to Stripe:**
```ts
import Stripe from 'stripe';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2023-10-16',
});

export async function reportTokenUsage(subscriptionItemId: string, tokensUsed: number) {
  await stripe.subscriptionItems.createUsageRecord(
    subscriptionItemId,
    {
      quantity: Math.ceil(tokensUsed / 1000), // bill in increments of 1k
      timestamp: Math.floor(Date.now() / 1000),
      action: 'increment',
    }
  );
}
```

---

## 3. Redis Rate Limiting & Quota Management

Using Token Bucket algorithm via Redis to prevent runaway API costs:
- Maximum execution per user: 60 runs / minute.
- Maximum organization budget cap: configurable hard-stop (e.g. $500/month) to prevent accidental enterprise billing surges.

