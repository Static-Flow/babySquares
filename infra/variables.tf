variable "region" {
  description = "AWS region. CloudFront's certificate must live in us-east-1, so the whole stack stays there."
  type        = string
  default     = "us-east-1"
}

variable "domain_name" {
  description = "Public hostname for the site."
  type        = string
  default     = "squares.kashx.io"
}

variable "hosted_zone_id" {
  description = "Route53 hosted zone for kashx.io."
  type        = string
  default     = "Z08353403HFCC10METPVX"
}

variable "certificate_arn" {
  description = "Existing ACM certificate covering *.kashx.io in us-east-1."
  type        = string
  default     = "arn:aws:acm:us-east-1:205795897660:certificate/3afff286-84d7-4500-860c-d4e2b01e5b5a"
}

variable "admin_key" {
  description = "Secret that unlocks the admin panel via squares.kashx.io/#admin=<key>."
  type        = string
  sensitive   = true
}

variable "lock_at" {
  description = "ISO-8601 instant after which picks are frozen. Default is Friday 2026-08-07 12:00 AM US Central."
  type        = string
  default     = "2026-08-07T05:00:00Z"
}

variable "venmo_handle" {
  description = "Venmo username that collects the buy-ins."
  type        = string
  default     = "tannerbeau"
}

variable "buy_in_cents" {
  description = "Cost of one square, in cents."
  type        = number
  default     = 500
}

variable "cut_rate" {
  description = "Fraction of the pot withheld for diapers."
  type        = number
  default     = 0.1
}

variable "project" {
  description = "Name prefix for all resources."
  type        = string
  default     = "baby-squares"
}
