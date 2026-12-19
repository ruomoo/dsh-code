# Terraform sample.
resource "aws_s3_bucket" "demo" {
  bucket = "demo-bucket-2026"
  tags = {
    Env = "dev"
  }
}
