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

## Production defaults

The chart ships with settings taken from what the containers need:

| Setting               | Backend                                                                                         | Frontend                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Probes                | startup and readiness on `GET /api/health`, port 8000                                           | startup and readiness on `GET /`, port 3000                             |
| Startup allowance     | 180 s (the compose file allows 60 s plus retries)                                               | 60 s                                                                    |
| Resources             | requests 250m CPU and 1Gi, memory limit 6Gi                                                     | requests 50m CPU and 128Mi, memory limit 512Mi                          |
| Root filesystem       | writable (the app writes under `/app`, and Tor and Chromium need scratch space)                 | writable, with `/tmp` and `/app/.next/cache` mounted from an `emptyDir` |
| Privilege             | non-root user 1001, no privilege escalation, all capabilities dropped, `RuntimeDefault` seccomp | same                                                                    |
| Service account token | not mounted                                                                                     | not mounted                                                             |

No CPU limit is set, so pods are never throttled. The backend memory limit is 6Gi because a backend with every feed enabled has been seen above 4Gi (the compose default); lower it if your node is small.

Two protections are off by default because they have not been proven on every setup. Turn them on once you have checked them with the trial install below:

- Liveness probes: `shadowbroker.controllers.<backend|frontend>.containers.main.probes.liveness.enabled: true`. The backend liveness probe restarts a pod that fails `/api/health` for two minutes.
- Frontend read-only root filesystem: `shadowbroker.controllers.frontend.containers.main.securityContext.readOnlyRootFilesystem: true`. The `/tmp` and `.next/cache` mounts it needs are already in place.

### Upgrading from earlier chart versions

These defaults change behaviour for an existing release:

- Memory limits did not exist before. A backend that uses more than 6Gi now restarts with `OOMKilled`. Raise `shadowbroker.controllers.backend.containers.main.resources.limits.memory` if needed.
- Readiness and startup probes did not exist before. A pod now receives traffic only after it answers.
- Pods no longer get a service account token. Neither service calls the Kubernetes API.
- Pods run with `RuntimeDefault` seccomp and no capabilities, and the pod `fsGroup` is 1001.

To keep the old behaviour for one setting, override it in your values file, for example `resources: {}` or `probes.readiness.enabled: false`.

### Trial install

Try the defaults in a throwaway namespace before upgrading a real release. This runs the same images on your cluster and does not touch your existing release.

```bash
helm dependency build helm/chart
helm install sb-trial helm/chart --namespace sb-trial --create-namespace \
  --set shadowbroker.controllers.frontend.containers.main.env.BACKEND_URL=http://sb-trial-backend.sb-trial.svc.cluster.local:8000
kubectl -n sb-trial get pods -w
```

Check:

1. Both pods reach `1/1 Running` with zero restarts. Time from creation to ready for the backend: `kubectl -n sb-trial get pod -l app.kubernetes.io/controller=backend -o jsonpath='{.items[0].status.conditions[?(@.type=="Ready")].lastTransitionTime}'` against `.metadata.creationTimestamp`. Startup must stay under 180 s.
2. `kubectl -n sb-trial describe pod` shows no probe failures beyond the first startup attempts.
3. `kubectl -n sb-trial port-forward svc/sb-trial-frontend 3000:3000` loads the map at `http://127.0.0.1:3000`.
4. `kubectl -n sb-trial top pod --containers` stays under the limits after an hour.
5. To test the optional protections, add `--set shadowbroker.controllers.frontend.containers.main.securityContext.readOnlyRootFilesystem=true` and `--set shadowbroker.controllers.backend.containers.main.probes.liveness.enabled=true` with `helm upgrade`, then repeat checks 1 to 3. `kubectl -n sb-trial logs deploy/sb-trial-frontend` showing `EROFS` means a path still needs a mount.

Remove it: `helm uninstall sb-trial -n sb-trial && kubectl delete namespace sb-trial`.

## Argo CD

`helm/examples/argocd-application.yaml` is an Argo CD `Application` that deploys this chart into the `shadowbroker` namespace with automated sync, pruning and self-heal. Apply it to the `argocd` namespace after creating the `shadowbroker-env` Secret described below, or leave the Secret out and the pods still start. Pin `targetRevision` to a tag or commit to stop following `main`. Put overrides under `spec.source.helm.valuesObject`.

## Configuration

### Backend Service

The backend deployment runs with the following settings by default:

| Parameter                                              | Description                   | Default                                                                                                    |
| ------------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `controllers.backend.type`                             | Controller type               | `deployment`                                                                                               |
| `controllers.backend.strategy`                         | Update strategy               | `RollingUpdate`                                                                                            |
| `controllers.backend.rollingUpdate.unavailable`        | Max unavailable during update | `1`                                                                                                        |
| `controllers.backend.containers.main.runAsUser`        | Security context user         | `1001`                                                                                                     |
| `controllers.backend.containers.main.runAsGroup`       | Security context group        | `1001`                                                                                                     |
| `controllers.backend.containers.main.image.repository` | Container image               | `registry.gitlab.com/bigbodycobain/shadowbroker/backend` (or `ghcr.io/bigbodycobain/shadowbroker-backend`) |
| `controllers.backend.containers.main.image.tag`        | Container tag                 | `latest`                                                                                                   |
| `controllers.backend.service.type`                     | Service type                  | `ClusterIP`                                                                                                |
| `controllers.backend.service.ports.http.port`          | HTTP port                     | `8000`                                                                                                     |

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

| Parameter                                               | Description                   | Default                                                                                                      |
| ------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `controllers.frontend.type`                             | Controller type               | `deployment`                                                                                                 |
| `controllers.frontend.strategy`                         | Update strategy               | `RollingUpdate`                                                                                              |
| `controllers.frontend.rollingUpdate.unavailable`        | Max unavailable during update | `1`                                                                                                          |
| `controllers.frontend.containers.main.runAsUser`        | Security context user         | `1001`                                                                                                       |
| `controllers.frontend.containers.main.runAsGroup`       | Security context group        | `1001`                                                                                                       |
| `controllers.frontend.containers.main.image.repository` | Container image               | `registry.gitlab.com/bigbodycobain/shadowbroker/frontend` (or `ghcr.io/bigbodycobain/shadowbroker-frontend`) |
| `controllers.frontend.containers.main.image.tag`        | Container tag                 | `latest`                                                                                                     |

#### Frontend Environment Variables

- `BACKEND_URL` - Backend API URL (defaults to Kubernetes service discovery)

### Service Configuration

| Parameter                          | Description        | Default     |
| ---------------------------------- | ------------------ | ----------- |
| `service.backend.type`             | Service type       | `ClusterIP` |
| `service.backend.ports.http.port`  | Backend HTTP port  | `8000`      |
| `service.frontend.type`            | Service type       | `ClusterIP` |
| `service.frontend.ports.http.port` | Frontend HTTP port | `3000`      |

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
