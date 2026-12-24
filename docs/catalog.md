# Built-in catalog

SystemArch comes with 96 definitions in 12 categories: 45 name a technology and 51 are generic. You can add your own in the component studio or with [packs](formats/packs.md).

All of them are written for this project and use version 1.0.0. They describe kinds of components, not certified products. A name such as PostgreSQL only says what a component stands for; it does not mean that its maker supports or endorses SystemArch. There are no product logos.

Values such as a service time or a storage limit start as unknown. SystemArch never fills in a benchmark. Load profiles in a scenario are always yours to enter.

A published definition never changes. A project keeps the exact version and content it uses, so a later SystemArch release cannot alter your model.

Together they use 64 capabilities. Capabilities can be searched and filtered in the catalog, and review rules can select components by them.

| Category | Definitions |
| --- | --- |
| Clients | 4 |
| Routing | 10 |
| Compute | 10 |
| Data | 20 |
| Messaging | 8 |
| Storage | 7 |
| Platform | 7 |
| Security | 6 |
| Delivery | 5 |
| Data & AI | 8 |
| Observability | 7 |
| Structure | 4 |

## Clients

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Actor | `actor` | generic | initiate interaction |
| Web client | `web-client` | generic | send requests |
| Mobile client | `mobile-client` | generic | send requests |
| CLI client | `cli-client` | generic | send requests |

## Routing

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| API gateway | `api-gateway` | generic | route requests, authenticate |
| Reverse proxy | `reverse-proxy` | generic | forward requests |
| Load balancer | `load-balancer` | generic | balance requests |
| Nginx | `nginx` | technology | route requests, traffic policy |
| HAProxy | `haproxy` | technology | route requests, traffic policy |
| Envoy | `envoy` | technology | route requests, traffic policy |
| Traefik | `traefik` | technology | route requests, traffic policy |
| Kong | `kong` | technology | route requests, traffic policy |
| DNS service | `dns` | generic | route requests, traffic policy |
| CDN | `cdn` | generic | route requests, traffic policy |

## Compute

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Service | `service` | generic | handle requests |
| Worker | `worker` | generic | consume jobs |
| Batch job | `batch-job` | generic | batch processing |
| Function | `function` | generic | on demand execution |
| Node.js service | `node-service` | technology | handle requests, run code |
| Python service | `python-service` | technology | handle requests, run code |
| JVM service | `jvm-service` | technology | handle requests, run code |
| Container workload | `container-workload` | technology | handle requests, run code |
| Scheduled function | `scheduled-function` | technology | run scheduled work, run code |
| Celery worker | `celery-worker` | technology | consume jobs, run code |

## Data

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Relational database | `relational-db` | generic | transactions, sql |
| NoSQL database | `nosql-db` | generic | store records |
| Cache | `cache` | generic | cache values |
| Search index | `search` | generic | index records, search records |
| PostgreSQL | `postgresql` | technology | transactions, data access |
| MySQL | `mysql` | technology | sql, data access |
| MariaDB | `mariadb` | technology | sql, data access |
| SQLite | `sqlite` | technology | sql, data access |
| MongoDB | `mongodb` | technology | store documents, data access |
| Cassandra | `cassandra` | technology | store records, data access |
| Neo4j | `neo4j` | technology | graph query, data access |
| ClickHouse | `clickhouse` | technology | analytics query, data access |
| InfluxDB | `influxdb` | technology | time series, data access |
| OpenSearch | `opensearch` | technology | search records, data access |
| Elasticsearch | `elasticsearch` | technology | index records, data access |
| Qdrant | `qdrant` | technology | vector search, data access |
| Milvus | `milvus` | technology | vector search, data access |
| Chroma | `chroma` | technology | vector search, data access |
| Redis | `redis` | technology | cache values, data access |
| Memcached | `memcached` | technology | cache values, data access |

## Messaging

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Queue | `queue` | generic | buffer messages |
| Event stream | `event-stream` | generic | append events, replay events |
| RabbitMQ | `rabbitmq` | technology | publish events, consume events |
| Kafka | `kafka` | technology | publish events, consume events |
| NATS | `nats` | technology | publish events, consume events |
| Pulsar | `pulsar` | technology | publish events, consume events |
| Redis Streams | `redis-streams` | technology | publish events, consume events |
| Event bus | `event-bus` | generic | publish events, consume events |

## Storage

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Object store | `object-store` | generic | store objects |
| MinIO | `minio` | technology | store objects, retain data |
| S3-compatible object store | `s3-compatible` | generic | store objects, retain data |
| Filesystem | `filesystem` | generic | store objects, retain data |
| Blob store | `blob-store` | generic | store objects, retain data |
| Persistent volume | `volume` | generic | store objects, retain data |
| Backup store | `backup` | generic | store objects, retain data |

## Platform

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Deployment node | `deployment-node` | generic | host workloads |
| Linux host | `linux-host` | technology | host workloads, configure resource |
| Kubernetes cluster | `kubernetes-cluster` | technology | host workloads, configure resource |
| Kubernetes pod | `kubernetes-pod` | technology | host workloads, configure resource |
| Kubernetes service | `kubernetes-service` | technology | host workloads, configure resource |
| Serverless runtime | `serverless-runtime` | generic | host workloads, configure resource |
| Network segment | `network-segment` | generic | host workloads, configure resource |

## Security

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Identity provider | `identity-provider` | generic | authenticate, enforce policy |
| OAuth/OIDC gateway | `oidc-gateway` | generic | authorize, enforce policy |
| Secrets vault | `vault` | generic | manage secrets, enforce policy |
| Firewall | `firewall` | generic | filter traffic, enforce policy |
| Trust boundary | `trust-boundary` | generic | separate contexts, enforce policy |
| Key management service | `key-management` | generic | manage keys, enforce policy |

## Delivery

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Git repository | `git-repository` | technology | store source, deliver software |
| CI runner | `ci-runner` | generic | execute builds, deliver software |
| CI pipeline | `ci-pipeline` | generic | coordinate builds, deliver software |
| Container registry | `container-registry` | generic | store images, deliver software |
| Artifact store | `artifact-store` | generic | store artifacts, deliver software |

## Data & AI

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Airflow DAG | `airflow` | technology | schedule tasks, process data |
| Spark | `spark` | technology | batch processing, process data |
| Flink | `flink` | technology | stream processing, process data |
| ETL stage | `etl-stage` | generic | transform data, process data |
| Model inference | `model-inference` | generic | run inference, process data |
| Vector search service | `vector-search` | generic | vector search, process data |
| External LLM | `external-llm` | generic | generate text, process data |
| Modeled AI agent | `modeled-agent` | generic | orchestrate tasks, process data |

## Observability

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| Monitor | `monitor` | generic | collect telemetry, evaluate signals |
| Prometheus | `prometheus` | technology | collect metrics, observe system |
| Grafana | `grafana` | technology | visualize metrics, observe system |
| OpenTelemetry collector | `opentelemetry` | technology | collect telemetry, observe system |
| Jaeger | `jaeger` | technology | query traces, observe system |
| Log store | `log-store` | generic | store logs, observe system |
| Log agent | `log-agent` | generic | forward logs, observe system |

## Structure

| Name | ID after `systemarch.core/` | Kind | Capabilities |
| --- | --- | --- | --- |
| External system | `external-system` | generic | integrate |
| Composite system | `composite` | composite | contain components |
| Boundary | `boundary` | generic | separate contexts |
| Third-party API | `third-party-api` | generic | integrate, request external data |
