output "vpc_id" {
  value = aws_vpc.main.id
}

output "documents_bucket_name" {
  value = aws_s3_bucket.documents.id
}

output "audit_archive_bucket_name" {
  value = aws_s3_bucket.audit_archive.id
}

output "rds_endpoint" {
  value = aws_db_instance.postgres.endpoint
}

output "alb_dns_name" {
  value = aws_lb.app.dns_name
}

output "ecs_cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "api_task_role_arn" {
  value = aws_iam_role.api_task.arn
}

output "ai_worker_task_role_arn" {
  value = aws_iam_role.ai_worker_task.arn
}
