variable "aws_region" { type = string default = "us-east-1" }
variable "primary_bucket" { type = string }
variable "replica_bucket" { type = string }
variable "replica_bucket_arn" { type = string default = "" }
