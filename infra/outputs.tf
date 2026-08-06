output "site_url" {
  description = "Public URL to share."
  value       = "https://${var.domain_name}"
}

output "admin_url" {
  description = "Admin panel. Keep this link private."
  value       = "https://${var.domain_name}/#admin=${var.admin_key}"
  sensitive   = true
}

output "api_endpoint" {
  description = "Direct API Gateway endpoint, for debugging only."
  value       = aws_apigatewayv2_api.api.api_endpoint
}

output "bucket" {
  value = aws_s3_bucket.site.id
}

output "cloudfront_domain" {
  value = aws_cloudfront_distribution.site.domain_name
}

output "table_name" {
  value = aws_dynamodb_table.picks.name
}

output "lock_at" {
  description = "Instant picks freeze."
  value       = var.lock_at
}
