# AWS Hosting Architecture & Cost Estimates

## 1. Hosting Option Comparison

| Option | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| **AWS ECS Fargate + RDS PostgreSQL 16 + Private S3 + ALB** | Zero OS patching, per-task IAM roles, private VPC subnets, straightforward blue/green/rolling ECS rollbacks, native Secrets Manager & CloudWatch integration | Slightly higher per-vCPU cost than raw EC2 | **Recommended (MVP & Production)** |
| **Amazon EKS (Kubernetes)** | Ecosystem portability, advanced autoscaling | High control-plane ($73/mo) + operational complexity unjustified for 4 containers | Deferred |
| **Single EC2 + Docker Compose** | Lowest monthly cost (~$45/mo) | Manual OS/Docker patching, single-host SPOF, weaker IAM task isolation | Acceptable only for ephemeral dev sandboxes |

---

## 2. Recommended Staging & Production Architecture

```mermaid
flowchart LR
  User["Browser (HTTPS TLS 1.3)"] --> ALB["Application Load Balancer (ACM TLS)"]
  ALB -->|"/api/*"| API["ECS Fargate: tenderly-api (non-root node)"]
  ALB -->|"/*"| Web["ECS Fargate: tenderly-web (nginx)"]
  API -->|"Private Subnet :5432"| RDS["Amazon RDS PostgreSQL 16 (KMS Encrypted)"]
  API -->|"Private VPC :3310"| ClamAV["ECS Fargate: clamav (clamd)"]
  API -->|"Private S3 + KMS"| S3["Private S3 Documents + WORM Audit Archive"]
  AI["ECS Fargate: tenderly-ai-worker (non-root python)"] -->|"Claim Jobs :5432"| RDS
  AI -->|"Read clean/* Only"| S3
  AI -->|"Outbound HTTPS (BD-05 ZDR)"| OpenAI["OpenAI Responses API"]
```

Infrastructure as Code is defined in [infra/terraform/main.tf](../../infra/terraform/main.tf).

---

## 3. Estimated Monthly AWS Costs (us-east-1 Baseline)

> **Note:** Estimates are planning baselines excluding variable data transfer and OpenAI token spend. Do not provision paid resources until environment approval is granted.

| Resource | Staging Estimate | Production Estimate (HA) | Notes |
| --- | --- | --- | --- |
| **ALB + ACM TLS Certificate** | ~$20 | ~$25 | ACM public certs are free; ALB base + minimal LCUs |
| **ECS Fargate (`web` + `api` + `ai-worker` + `clamav`)** | ~$48 | ~$165 | Staging: 0.25–0.5 vCPU single tasks; Prod: 2x `api` + `clamav` + `ai-worker` (2 GiB RAM for ClamAV `.cvd`) |
| **Amazon RDS PostgreSQL 16 (Encrypted)** | ~$15 (`db.t4g.micro`, Single-AZ) | ~$75 (`db.t4g.small`, Multi-AZ) | 20 GB (staging) / 100 GB (prod) GP3 + 7d/35d backups |
| **Amazon S3 + KMS + Object Lock Audit Archive** | ~$3 | ~$15 | KMS key ($1/mo) + S3 storage & requests |
| **Secrets Manager + CloudWatch Logs** | ~$5 | ~$15 | 2 runtime secrets ($0.80/mo) + 14d/90d log retention |
| **Optional ElastiCache Redis (Multi-Replica Throttling)** | $0 (in-memory OK for 1 task) | ~$15–$50 | Required only when scaling `api` > 1 replica |
| **Estimated AWS Monthly Total** | **~$91 / month** | **~$310–$360 / month** | Excludes OpenAI API usage (e.g., ~$0.005–$0.02 per document job on `gpt-4o-2024-08-06`) |
