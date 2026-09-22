{{/*
Expand the name of the chart.
*/}}
{{- define "nexusbmc.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
We truncate at 63 chars because some Kubernetes name fields are limited to this (by the DNS naming spec).
If release name contains chart name it will be used as a full name.
*/}}
{{- define "nexusbmc.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "nexusbmc.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels applied to every resource.
*/}}
{{- define "nexusbmc.labels" -}}
helm.sh/chart: {{ include "nexusbmc.chart" . }}
{{ include "nexusbmc.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels — used in matchLabels and pod template labels.
*/}}
{{- define "nexusbmc.selectorLabels" -}}
app.kubernetes.io/name: {{ include "nexusbmc.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Backend-specific selector labels.
*/}}
{{- define "nexusbmc.backend.selectorLabels" -}}
app.kubernetes.io/name: {{ include "nexusbmc.name" . }}-backend
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: backend
{{- end }}

{{/*
Frontend-specific selector labels.
*/}}
{{- define "nexusbmc.frontend.selectorLabels" -}}
app.kubernetes.io/name: {{ include "nexusbmc.name" . }}-frontend
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: frontend
{{- end }}

{{/*
Backend common labels (selector labels + chart meta labels).
*/}}
{{- define "nexusbmc.backend.labels" -}}
helm.sh/chart: {{ include "nexusbmc.chart" . }}
{{ include "nexusbmc.backend.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Frontend common labels.
*/}}
{{- define "nexusbmc.frontend.labels" -}}
helm.sh/chart: {{ include "nexusbmc.chart" . }}
{{ include "nexusbmc.frontend.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
ServiceAccount name.
*/}}
{{- define "nexusbmc.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "nexusbmc.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Backend image reference — registry/repository:tag.
The tag preference order: .Values.backend.image.tag → .Values.global.imageTag → Chart.AppVersion
*/}}
{{- define "nexusbmc.backend.image" -}}
{{- $registry := .Values.global.registry }}
{{- $repository := .Values.backend.image.repository }}
{{- $tag := coalesce .Values.backend.image.tag .Values.global.imageTag .Chart.AppVersion }}
{{- printf "%s/%s:%s" $registry $repository $tag }}
{{- end }}

{{/*
Frontend image reference.
*/}}
{{- define "nexusbmc.frontend.image" -}}
{{- $registry := .Values.global.registry }}
{{- $repository := .Values.frontend.image.repository }}
{{- $tag := coalesce .Values.frontend.image.tag .Values.global.imageTag .Chart.AppVersion }}
{{- printf "%s/%s:%s" $registry $repository $tag }}
{{- end }}

{{/*
Backend ConfigMap name.
*/}}
{{- define "nexusbmc.backend.configmapName" -}}
{{- printf "%s-backend-config" (include "nexusbmc.fullname" .) }}
{{- end }}

{{/*
Backend Secret name (for user-supplied env secrets via values.backend.secrets).
*/}}
{{- define "nexusbmc.backend.secretName" -}}
{{- printf "%s-backend-secret" (include "nexusbmc.fullname" .) }}
{{- end }}

{{/*
PVC name for backend uploads.
*/}}
{{- define "nexusbmc.backend.uploadsPVCName" -}}
{{- printf "%s-backend-uploads" (include "nexusbmc.fullname" .) }}
{{- end }}

{{/*
Render imagePullSecrets if configured globally.
*/}}
{{- define "nexusbmc.imagePullSecrets" -}}
{{- if .Values.global.imagePullSecrets }}
imagePullSecrets:
  {{- range .Values.global.imagePullSecrets }}
  - name: {{ . }}
  {{- end }}
{{- end }}
{{- end }}
