# ShadowBroker Helm Chart

A Helm chart for deploying ShadowBroker services (backend and frontend).

## Prerequisites

- Helm >= 3.0
- Kubernetes cluster with access to the `bjw-s-labs` Helm repository
- Your OWN ingress controller, Gateway API, etc

[`ingress-nginx` has been deprecated and as of writing this](https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/) we do not feel comfortable hard-coding in an ingress implementation!

Consider using ingress controllers like Traefik and Cert-Manager for automatic SSL/TLS termination and dynamic route management.

- [traefik](https://traefik.io/traefik)
- [cert-manager](https://cert-manager.io/)

## Installation

### Add the Helm repository

```bash
helm repo add bjw-s-labs https://bjw-s-labs.github.io/helm-charts/
helm repo update
```

### Install the chart

```bash
helm install shadowbroker ./chart --create-namespace
```

Or use the repository:

```bash
helm install shadowbroker bjw-s-labs/app-template \
  --namespace shadowbroker \
  -f values.yaml
```

## Configuration

### Backend Service

The backend deployment runs with the following settings by default:

| Parameter | Description | Default |
|-----------|-------------|---------|
| `controllers.backend.type` | Controller type | `deployment` |
| `controllers.backend.strategy` | Update strategy | `RollingUpdate` |
| `controllers.backend.rollingUpdate.unavailable` | Max unavailable during update | `1` |
| `controllers.backend.containers.main.runAsUser` | Security context user | `1001` |
| `controllers.backend.containers.main.runAsGroup` | Security context group | `1001` |
| `controllers.backend.containers.main.image.repository` | Container image | `registry.gitlab.com/bigbodycobain/shadowbroker/backend` (or `ghcr.io/bigbodycobain/shadowbroker-backend`) |
| `controllers.backend.containers.main.image.tag` | Container tag | `latest` |
| `controllers.backend.service.type` | Service type | `ClusterIP` |
| `controllers.backend.service.ports.http.port` | HTTP port | `8000` |

#### Backend Environment Variables

Credentials are passed by reference, never as values in a values file. The backend reads every key of the referenced Secrets as an environment variable, so each key must be named exactly like the variable it sets, for example `AIS_API_KEY`, `OPENSKY_CLIENT_ID` or `FIRMS_MAP_KEY`. See `.env.example` in the repository root for the full list of variables.

By default the chart references one Secret named `shadowbroker-env` and marks it optional. The pods start even if the Secret does not exist or holds only some keys. A data source whose key is absent stays unavailable.

Any tool that produces a Kubernetes Secret works. The chart does not need to change.

Plain Kubernetes Secret:

```bash
kubectl create secret generic shadowbroker-env \
  --namespace shadowbroker \
  --from-literal=AIS_API_KEY=... \
  --from-literal=OPENSKY_CLIENT_ID=... \
  --from-literal=OPENSKY_CLIENT_SECRET=...
```

1Password Kubernetes operator. Name the item fields after the environment variables and let the operator create the Secret:

```yaml
apiVersion: onepassword.com/v1
kind: OnePasswordItem
metadata:
  name: shadowbroker-env
  namespace: shadowbroker
spec:
  itemPath: vaults/<vault>/items/<item>
```

External Secrets Operator with Vault, or any other store it supports:

```yaml
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: shadowbroker-env
  namespace: shadowbroker
spec:
  secretStoreRef:
    kind: ClusterSecretStore
    name: vault
  target:
    name: shadowbroker-env
  dataFrom:
    - extract:
        key: shadowbroker
```

To read from a differently named Secret, or from several, replace the list in your values file. Helm replaces lists as a whole, so repeat every Secret you want:

```yaml
shadowbroker:
  controllers:
    backend:
      containers:
        main:
          envFrom:
            - secretRef:
                name: shadowbroker-feeds
                optional: true
            - secretRef:
                name: shadowbroker-mesh
                optional: true
```

When a Secret stores a key under a different name than the variable, reference that single key. Unlike `envFrom`, a missing key here stops the pod from starting:

```yaml
shadowbroker:
  controllers:
    backend:
      containers:
        main:
          env:
            AIS_API_KEY:
              secretKeyRef:
                name: my-secret
                key: ais-token
```

### Frontend Service

The frontend deployment configuration:

| Parameter | Description | Default |
|-----------|-------------|---------|
| `controllers.frontend.type` | Controller type | `deployment` |
| `controllers.frontend.strategy` | Update strategy | `RollingUpdate` |
| `controllers.frontend.rollingUpdate.unavailable` | Max unavailable during update | `1` |
| `controllers.frontend.containers.main.runAsUser` | Security context user | `1001` |
| `controllers.frontend.containers.main.runAsGroup` | Security context group | `1001` |
| `controllers.frontend.containers.main.image.repository` | Container image | `registry.gitlab.com/bigbodycobain/shadowbroker/frontend` (or `ghcr.io/bigbodycobain/shadowbroker-frontend`) |
| `controllers.frontend.containers.main.image.tag` | Container tag | `latest` |

#### Frontend Environment Variables

- `BACKEND_URL` - Backend API URL (defaults to Kubernetes service discovery)

### Service Configuration

| Parameter | Description | Default |
|-----------|-------------|---------|
| `service.backend.type` | Service type | `ClusterIP` |
| `service.backend.ports.http.port` | Backend HTTP port | `8000` |
| `service.frontend.type` | Service type | `ClusterIP` |
| `service.frontend.ports.http.port` | Frontend HTTP port | `3000` |

## Uninstall

```bash
helm uninstall shadowbroker -n shadowbroker
```

## Development

For development with local images, modify the image paths and tags:

```yaml
controllers:
  backend:
    containers:
      main:
        image:
          repository: localhost/my-backend-image
          tag: dev-latest
  frontend:
    containers:
      main:
        image:
          repository: localhost/my-frontend-image
          tag: dev-latest
```

## Values Schema

This chart uses the `app-template` Helm chart as a base. Refer to the [app-template documentation](https://bjw-s-labs.github.io/helm-charts/) for additional customization options.
