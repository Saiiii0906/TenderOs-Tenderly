variable "project_name" {
  type        = string
  default     = "tenderly"
  description = "Resource naming prefix."
}

variable "environment" {
  type        = string
  description = "Target environment (staging or production)."
  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_allocated_storage_gb" {
  type    = number
  default = 20
}

variable "db_multi_az" {
  type    = bool
  default = false
}

variable "db_backup_retention_days" {
  type    = number
  default = 7
}

variable "frontend_origin" {
  type        = string
  description = "Allowed CORS origin for the Tenderly web application (e.g. https://app.tenderly.example.com)."
}

variable "acm_certificate_arn" {
  type        = string
  description = "ACM TLS certificate ARN attached to the HTTPS Application Load Balancer listener."
}
