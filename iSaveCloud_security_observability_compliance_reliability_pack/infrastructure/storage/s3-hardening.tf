resource "aws_s3_bucket_versioning" "primary" {
  bucket = var.primary_bucket
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_object_lock_configuration" "primary" {
  bucket = var.primary_bucket
  rule { default_retention { mode = "GOVERNANCE" days = 30 } }
}
resource "aws_s3_bucket_lifecycle_configuration" "primary" {
  bucket = var.primary_bucket
  rule {
    id = "archive-old-versions"
    status = "Enabled"
    noncurrent_version_transition { noncurrent_days = 30 storage_class = "STANDARD_IA" }
    noncurrent_version_expiration { noncurrent_days = 365 }
  }
}
resource "aws_s3_bucket_replication_configuration" "replication" {
  role   = aws_iam_role.replication.arn
  bucket = var.primary_bucket
  rule {
    id = "replicate-all"
    status = "Enabled"
    destination { bucket = var.replica_bucket_arn storage_class = "STANDARD" }
  }
}
