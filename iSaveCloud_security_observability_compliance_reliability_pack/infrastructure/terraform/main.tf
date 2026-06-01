terraform {
  required_version = ">= 1.6.0"
  required_providers { aws = { source = "hashicorp/aws", version = ">= 5.0" } }
}
provider "aws" { region = var.aws_region }
resource "aws_kms_key" "vault" {
  description             = "iSaveCloud envelope encryption master key"
  deletion_window_in_days = 30
  enable_key_rotation     = true
}
resource "aws_kms_alias" "vault" {
  name          = "alias/isavecloud-vault"
  target_key_id = aws_kms_key.vault.key_id
}
resource "aws_s3_bucket" "primary" { bucket = var.primary_bucket object_lock_enabled = true }
resource "aws_s3_bucket" "replica" { bucket = var.replica_bucket object_lock_enabled = true }
