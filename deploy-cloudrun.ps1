<#
.SYNOPSIS
  Deploys Boole Study (The Laws of Thought) to Google Cloud Run with GEMINI_API_KEY
  stored safely as a server-side secret in Google Cloud Secret Manager.

.EXAMPLE
  .\deploy-cloudrun.ps1 -ProjectId "my-gcp-project" -Region "us-central1"
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectId,

  [string]$Region = "us-central1",
  [string]$ServiceName = "boole-study",
  [string]$SecretName = "GEMINI_API_KEY"
)

$ErrorActionPreference = "Stop"

Write-Host "1/3 Setting active GCP project to $ProjectId..." -ForegroundColor Cyan
gcloud config set project $ProjectId | Out-Null

Write-Host "2/3 Ensuring Secret Manager secret '$SecretName' exists..." -ForegroundColor Cyan
$secretExists = $false
try {
  gcloud secrets describe $SecretName --project $ProjectId 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { $secretExists = $true }
} catch {}

if (-not $secretExists) {
  $apiKey = Read-Host "Paste your GEMINI_API_KEY (from https://aistudio.google.com/apikey)" -AsSecureString
  $plainKey = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
    [Runtime.InteropServices.Marshal]::SecureStringToBSTR($apiKey)
  )
  if (-not $plainKey) { throw "GEMINI_API_KEY cannot be empty." }
  $plainKey | gcloud secrets create $SecretName --data-file=- --project $ProjectId
  Write-Host "Created secret '$SecretName' in Secret Manager." -ForegroundColor Green
} else {
  Write-Host "Secret '$SecretName' already exists in Secret Manager." -ForegroundColor Green
}

Write-Host "3/3 Building container and deploying '$ServiceName' to Cloud Run ($Region)..." -ForegroundColor Cyan
gcloud run deploy $ServiceName `
  --source . `
  --region $Region `
  --allow-unauthenticated `
  --set-secrets="GEMINI_API_KEY=${SecretName}:latest" `
  --set-env-vars="CHAT_MODEL=gemini-2.5-flash,ASK_RATE_LIMIT_PER_MIN=10,ASK_DAILY_LIMIT_PER_IP=60" `
  --memory=512Mi `
  --max-instances=3

Write-Host "`nDeployment complete! Visitors can use the public URL above without ever seeing your GEMINI_API_KEY." -ForegroundColor Green
