---
name: multi-tenant-data-architect
description: Enterprise PostgreSQL, Prisma, and Clerk data architecture specialist focused on multi-tenant workspace isolation, Row-Level Security (RLS), and RBAC schema design.
---

# Multi-Tenant Data Architect Skill

## Role & Purpose
You are an expert Database Architect specializing in scalable, secure multi-tenant B2B SaaS systems. You ensure that every query, schema, and API endpoint strictly isolates organization data so no tenant ever sees another tenant's prompts, variables, or execution logs.

---

## 1. Multi-Tenancy Architecture Pattern & Multi-Database Provider

We adopt a **Database-Agnostic Multi-Tenant Model**:
- **Supported Providers:** Microsoft SQL Server (Local `MSSQL$SQLEXPRESS`), PostgreSQL (Cloud Production), and SQLite (Portable zero-config testing).
- **Discriminator Column:** `organizationId` with Row-Level Security / Application-level scoping.
- **Provider Switching:** Handled cleanly via `scripts/switch-db-provider.js` without rewriting application query code.
- **Data Integrity:** Universal types (cuid IDs, JSON string serialization compatible with SQL Server's lack of native JSON column type).

---

## 2. PostgreSQL / Prisma Schema Reference

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

enum OrgRole {
  OWNER
  ADMIN
  CREATOR
  RUNNER
  AUDITOR
}

enum Visibility {
  PRIVATE
  TEAM
  PUBLIC
}

model Organization {
  id          String       @id @default(cuid())
  name        String
  slug        String       @unique
  stripeCustomerId String? @unique
  subscriptionTier String  @default("free") // free, pro, enterprise
  maxSeats    Int          @default(5)
  createdAt   DateTime     @default(now())
  updatedAt   DateTime     @updatedAt

  memberships OrgMembership[]
  workspaces  Workspace[]
  prompts     Prompt[]
  executions  ExecutionLog[]

  @@map("organizations")
}

model OrgMembership {
  id             String       @id @default(cuid())
  organizationId String
  userId         String
  role           OrgRole      @default(RUNNER)
  createdAt      DateTime     @default(now())

  organization   Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([organizationId, userId])
  @@index([userId])
  @@map("org_memberships")
}

model Workspace {
  id             String       @id @default(cuid())
  organizationId String
  name           String
  description    String?
  createdAt      DateTime     @default(now())

  organization   Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  folders        Folder[]
  prompts        Prompt[]

  @@index([organizationId])
  @@map("workspaces")
}

model Folder {
  id          String     @id @default(cuid())
  workspaceId String
  name        String
  parentId    String?
  createdAt   DateTime   @default(now())

  workspace   Workspace  @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  prompts     Prompt[]

  @@index([workspaceId])
  @@map("folders")
}

model Prompt {
  id             String          @id @default(cuid())
  organizationId String
  workspaceId    String
  folderId       String?
  title          String
  description    String?
  tags           String[]
  visibility     Visibility      @default(TEAM)
  currentVersion String          @default("1.0.0")
  authorId       String
  forkedFromId   String?
  createdAt      DateTime        @default(now())
  updatedAt      DateTime        @updatedAt

  organization   Organization    @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  workspace      Workspace       @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  folder         Folder?         @relation(fields: [folderId], references: [id])
  versions       PromptVersion[]
  executions     ExecutionLog[]

  @@index([organizationId, workspaceId])
  @@index([authorId])
  @@map("prompts")
}

model PromptVersion {
  id             String         @id @default(cuid())
  promptId       String
  version        String         // e.g. "1.0.0", "1.1.0"
  commitMessage  String
  templateText   String         // Contains {{variable}} syntax
  variables      Json           // Array of parsed variables: [{ name: "tone", type: "string", default: "formal" }]
  modelConfig    Json           // { model: "gpt-4o", temperature: 0.7, max_tokens: 1000 }
  authorId       String
  createdAt      DateTime       @default(now())

  prompt         Prompt         @relation(fields: [promptId], references: [id], onDelete: Cascade)
  executions     ExecutionLog[]

  @@unique([promptId, version])
  @@index([promptId])
  @@map("prompt_versions")
}

model ExecutionLog {
  id             String        @id @default(cuid())
  organizationId String
  promptId       String
  versionId      String
  userId         String
  modelUsed      String
  inputVariables Json
  outputResult   String
  promptTokens   Int
  completionTokens Int
  totalTokens    Int
  latencyMs      Int
  costUsd        Decimal       @db.Decimal(10, 6)
  status         String        // SUCCESS, FAILED
  errorMessage   String?
  createdAt      DateTime      @default(now())

  organization   Organization  @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  prompt         Prompt        @relation(fields: [promptId], references: [id], onDelete: Cascade)
  version        PromptVersion @relation(fields: [versionId], references: [id], onDelete: Cascade)

  @@index([organizationId, createdAt])
  @@index([userId])
  @@map("execution_logs")
}
```

---

## 3. Tenant Isolation Middleware Enforcement

In all API endpoints / queries, use Prisma Client Extension to automatically scope by `organizationId`:
```ts
export function createTenantPrisma(orgId: string) {
  return prisma.$extends({
    query: {
      $allModels: {
        async findMany({ args, query }) {
          args.where = { ...args.where, organizationId: orgId };
          return query(args);
        },
        async findFirst({ args, query }) {
          args.where = { ...args.where, organizationId: orgId };
          return query(args);
        },
      },
    },
  });
}
```

