import type { Definition, Property } from "./index.js";

function choice(key: string, label: string, description: string, options: string[], defaultValue?: string): Property {
  return { key, label, description, options, required: false, type: "enum",
    ...(defaultValue === undefined ? {} : { default: defaultValue }) };
}

function quantity(key: string, label: string, description: string, unit: "s" | "GiB"): Property {
  return { key, label, description, unit, required: false, type: "quantity" };
}

const protocol = choice("protocol", "Protocol", "Protocol used for requests.", ["http", "grpc", "tcp"], "http");
const retention = quantity("retention", "Retention period", "How long data is retained.", "s");
const capacity = quantity("capacity", "Storage capacity", "Configured storage limit.", "GiB");
const replicas: Property = { key: "replicas", label: "Replica count", type: "integer", required: false,
  description: "Number of configured replicas." };

const inbound = { key: "inbound", label: "Inbound requests", direction: "in", protocol: "http" } as const;
const outbound = { key: "outbound", label: "Outbound requests", direction: "out", protocol: "http" } as const;
const routing = [inbound, outbound];

function starter(
  slug: string, name: string, category: string, description: string,
  capabilities: string[], properties: Property[] = [], defaultInterfaces: Definition["defaultInterfaces"] = [],
  kind: Definition["kind"] = "generic",
): Definition {
  return {
    id: `systemarch.core/${slug}`, version: "1.0.0", name, category, description, kind,
    capabilities, properties, defaultInterfaces,
    visualRef: { id: `systemarch.visual/${category.toLowerCase()}`, version: "1.0.0" },
    provenance: { source: "builtin" },
  };
}

export const starters = [
  starter("actor", "Actor", "Clients", "A person or role interacting with the architecture.", ["initiate-interaction"]),
  starter("web-client", "Web client", "Clients", "An application running in a browser.", ["send-requests"], [protocol], [outbound]),
  starter("mobile-client", "Mobile client", "Clients", "An application running on a mobile device.", ["send-requests"], [protocol], [outbound]),
  starter("cli-client", "CLI client", "Clients", "A command line application.", ["send-requests"], [], [outbound]),
  starter("service", "Service", "Compute", "A process exposing application behavior.", ["handle-requests"], [protocol, replicas], [inbound]),
  starter("worker", "Worker", "Compute", "A process consuming background work.", ["consume-jobs"], [replicas]),
  starter("batch-job", "Batch job", "Compute", "A job processing a bounded set of inputs.", ["batch-processing"], [quantity("timeout", "Timeout", "Maximum job duration.", "s")]),
  starter("function", "Function", "Compute", "A runtime invoked by a request or event.", ["on-demand-execution"], [quantity("timeout", "Timeout", "Maximum invocation duration.", "s")]),
  starter("api-gateway", "API gateway", "Routing", "An entry point that routes requests and can apply policy.", ["route-requests", "authenticate"],
    [protocol, choice("authentication", "Authentication", "Policy applied at the gateway.", ["none", "token", "mutual-tls"])], routing),
  starter("reverse-proxy", "Reverse proxy", "Routing", "A proxy forwarding requests to upstream services.", ["forward-requests"], [protocol], routing),
  starter("load-balancer", "Load balancer", "Routing", "Distributes requests across targets.", ["balance-requests"],
    [choice("strategy", "Strategy", "How targets are selected.", ["round-robin", "least-connections", "hash"])], routing),
  starter("relational-db", "Relational database", "Data", "A database organized around relational tables.", ["transactions", "sql"], [capacity, replicas]),
  starter("nosql-db", "NoSQL database", "Data", "A database using a nonrelational data model.", ["store-records"], [capacity, replicas,
    choice("consistency", "Consistency", "Configured read consistency policy.", ["strong", "eventual"])]),
  starter("cache", "Cache", "Data", "Temporary storage for reusable values.", ["cache-values"],
    [quantity("ttl", "Time to live", "How long entries remain valid.", "s"),
      choice("eviction", "Eviction policy", "How entries are selected for eviction.", ["lru", "lfu", "fifo"])]),
  starter("search", "Search index", "Data", "An index for retrieving matching records.", ["index-records", "search-records"], [capacity]),
  starter("queue", "Queue", "Messaging", "Buffers messages for consumers.", ["buffer-messages"], [retention,
    choice("delivery", "Delivery", "Expected delivery guarantee.", ["at-most-once", "at-least-once"])]),
  starter("event-stream", "Event stream", "Messaging", "An ordered event log supporting replay.", ["append-events", "replay-events"], [retention]),
  starter("object-store", "Object store", "Storage", "Stores objects addressed by keys.", ["store-objects"], [capacity, retention]),
  starter("external-system", "External system", "Structure", "A dependency operated outside the modeled system.", ["integrate"], [protocol], [inbound]),
  starter("composite", "Composite system", "Structure", "A system grouping related architecture elements.", ["contain-components"], [], [], "composite"),
  starter("boundary", "Boundary", "Structure", "A logical separation between parts of an architecture.", ["separate-contexts"]),
  starter("deployment-node", "Deployment node", "Platform", "A host or runtime that can run deployed workloads.", ["host-workloads"],
    [quantity("memory", "Memory", "Configured memory available to workloads.", "GiB")]),
  starter("monitor", "Monitor", "Observability", "A collector that receives telemetry and evaluates signals.", ["collect-telemetry", "evaluate-signals"], [retention]),
];

// Additional immutable v1 entries. No changes to the previously seeded starters.
// All descriptions describe modeling families, not verified deployments or benchmarks.
type StructuralKind=NonNullable<Definition["structuralProfile"]>["kind"];
type BehaviorKind=NonNullable<Definition["behaviorProfile"]>["kind"];
type Entry = {slug:string;name:string;category:string;description:string;structural:StructuralKind;behavior:BehaviorKind;
  kind:Definition["kind"];capabilities:string[];properties:Property[];ports?:Definition["defaultInterfaces"]};
const integer=(key:string,label:string,description:string):Property=>({key,label,description,type:"integer",required:false,constraints:{min:0}});
const optionalQuantity=(key:string,label:string,description:string,unit:"ms"|"s"|"bytes"|"MiB"|"GiB"):Property=>({key,label,description,type:"quantity",unit,required:false});
const textProperty=(key:string,label:string,description:string):Property=>({key,label,description,type:"string",required:false});
const booleanProperty=(key:string,label:string,description:string):Property=>({key,label,description,type:"boolean",required:false});
const dataPort=(protocol:string):Definition["defaultInterfaces"]=>[{key:"access",label:"Data access",direction:"bidirectional",protocol,interaction:"data-access"}];
const messagePorts:Definition["defaultInterfaces"]=[{key:"publish",label:"Publish",direction:"in",protocol:"message",interaction:"async-message"},{key:"consume",label:"Consume",direction:"out",protocol:"message",interaction:"async-message"}];
const reqPorts:Definition["defaultInterfaces"]=[{...inbound,interaction:"sync-request"},{...outbound,interaction:"sync-request"}];
const latency=optionalQuantity("assumed-service-time","Assumed service time","Optional user-modeled processing duration, not a measured benchmark.","ms");
const capacityInput=optionalQuantity("storage-limit","Storage limit","Optional modeled storage capacity.","GiB");
const retentionInput=optionalQuantity("retention-period","Retention","Configured retention assumption.","s");
const count=integer("replica-count","Replica count","Configured replica count, if known.");
const auth=choice("auth-mode","Authentication policy","Configured authentication mode.",["none","credential","token","mutual-tls"]);
const persistence=choice("persistence","Persistence","Configured persistence strategy.",["none","disk","replicated"]);
const computeProperties=[count,optionalQuantity("memory-limit","Memory limit","Configured memory per runtime.","MiB"),latency];
const routerProperties=[choice("routing-mode","Routing policy","Configured routing policy.",["host","path","round-robin","weighted"]),auth,latency];
const dbProperties=[capacityInput,count,persistence,latency];
const streamProperties=[retentionInput,integer("partition-count","Partitions","Configured partition count."),choice("delivery-mode","Delivery","Modeled delivery guarantee.",["at-most-once","at-least-once","exactly-once"]),latency];
const storageProperties=[capacityInput,retentionInput,booleanProperty("encryption-at-rest","Encryption at rest","Whether enabled in the modeled deployment.")];
const runtimeProperties=[count,optionalQuantity("memory-limit","Memory limit","Configured memory budget.","MiB")];
const telemetryProperties=[retentionInput,optionalQuantity("collection-interval","Collection interval","Optional modeled sampling interval.","s")];

const entries:Entry[]=[];
function add(slug:string,name:string,category:string,description:string,structural:StructuralKind,behavior:BehaviorKind,capabilities:string[],properties:Property[],ports:Definition["defaultInterfaces"]=[],kind:Definition["kind"]="technology"){
  entries.push({slug,name,category,description,structural,behavior,kind,capabilities,properties,ports});
}

add("node-service","Node.js service","Compute","JavaScript or TypeScript service running on a Node.js process.","compute","request-handler",["handle-requests", "run-code"],[...computeProperties,integer("event-loop-workers","Worker processes","Configured process count.")],reqPorts,"technology");
add("python-service","Python service","Compute","Python application process handling web or task workloads.","compute","request-handler",["handle-requests", "run-code"],[...computeProperties,integer("process-workers","Worker processes","Configured worker process count.")],reqPorts,"technology");
add("jvm-service","JVM service","Compute","Application service running in a Java virtual machine.","compute","request-handler",["handle-requests", "run-code"],[...computeProperties,optionalQuantity("heap-limit","Heap limit","Configured JVM heap budget.","MiB")],reqPorts,"technology");
add("container-workload","Container workload","Compute","Application packaged and run in a container.","compute","request-handler",["handle-requests", "run-code"],[...computeProperties,textProperty("image-ref","Image reference","Configured image name or digest.")],reqPorts,"technology");
add("scheduled-function","Scheduled function","Compute","Function invoked on a configured schedule.","compute","worker",["run-scheduled-work", "run-code"],[...computeProperties,textProperty("schedule","Schedule","User-authored schedule expression.")],reqPorts,"technology");
add("celery-worker","Celery worker","Compute","Task worker consuming queued background jobs.","compute","worker",["consume-jobs", "run-code"],[...computeProperties,integer("concurrency","Concurrency","Configured simultaneous tasks.")],reqPorts,"technology");
add("nginx","Nginx","Routing","HTTP reverse proxy and web serving model.","routing","router",["route-requests", "traffic-policy"],[...routerProperties,booleanProperty("tls-termination","TLS termination","Whether TLS terminates here.")],reqPorts,"technology");
add("haproxy","HAProxy","Routing","Proxy and load-balancing model.","routing","router",["route-requests", "traffic-policy"],[...routerProperties,choice("transport","Transport","Modeled proxy mode.",["tcp","http"])],reqPorts,"technology");
add("envoy","Envoy","Routing","Service proxy with routing and traffic policy.","routing","router",["route-requests", "traffic-policy"],[...routerProperties,booleanProperty("retries-enabled","Retries","Whether retries are configured.")],reqPorts,"technology");
add("traefik","Traefik","Routing","Application routing proxy.","routing","router",["route-requests", "traffic-policy"],[...routerProperties,textProperty("provider","Discovery provider","Configured discovery source.")],reqPorts,"technology");
add("kong","Kong","Routing","API gateway applying routing and authentication policy.","routing","router",["route-requests", "traffic-policy"],[...routerProperties,integer("rate-limit","Rate limit","Configured request limit per policy window.")],reqPorts,"technology");
add("dns","DNS service","Routing","Resolves named services or addresses.","routing","router",["route-requests", "traffic-policy"],[...routerProperties,optionalQuantity("record-ttl","Record TTL","Configured DNS record TTL.","s")],reqPorts,"generic");
add("cdn","CDN","Routing","Caches and serves content near consumers.","routing","router",["route-requests", "traffic-policy"],[...routerProperties,optionalQuantity("cache-ttl","Cache TTL","Configured caching duration.","s")],reqPorts,"generic");
add("postgresql","PostgreSQL","Data","Relational SQL database with transaction and replication configuration.","data","database",["transactions", "data-access"],[...dbProperties,choice("replication","Replication","Configured replication mode.",["none","streaming","logical"])],dataPort("sql"),"technology");
add("mysql","MySQL","Data","Relational SQL database service.","data","database",["sql", "data-access"],[...dbProperties,choice("replication","Replication","Configured replication mode.",["none","async","group"])],dataPort("sql"),"technology");
add("mariadb","MariaDB","Data","Relational database service with SQL access.","data","database",["sql", "data-access"],[...dbProperties,choice("replication","Replication","Configured replication mode.",["none","async","cluster"])],dataPort("sql"),"technology");
add("sqlite","SQLite","Data","Embedded relational database file.","data","database",["sql", "data-access"],[...dbProperties,choice("journal-mode","Journal mode","Configured journal policy.",["delete","wal","memory"])],dataPort("sql"),"technology");
add("mongodb","MongoDB","Data","Document-oriented database.","data","database",["store-documents", "data-access"],[...dbProperties,choice("topology","Topology","Configured topology.",["standalone","replica-set","sharded"])],dataPort("mongodb"),"technology");
add("cassandra","Cassandra","Data","Distributed wide-column database.","data","database",["store-records", "data-access"],[...dbProperties,choice("consistency","Consistency","Configured consistency.",["one","quorum","all"])],dataPort("cql"),"technology");
add("neo4j","Neo4j","Data","Graph database representing relationships.","data","database",["graph-query", "data-access"],[...dbProperties,textProperty("database-name","Database name","Configured logical database.")],dataPort("bolt"),"technology");
add("clickhouse","ClickHouse","Data","Columnar database used for analytical queries.","data","database",["analytics-query", "data-access"],[...dbProperties,integer("shard-count","Shards","Configured shard count.")],dataPort("sql"),"technology");
add("influxdb","InfluxDB","Data","Time-series data store.","data","database",["time-series", "data-access"],[...dbProperties,retentionInput],dataPort("http"),"technology");
add("opensearch","OpenSearch","Data","Search and indexing engine.","data","database",["search-records", "data-access"],[...dbProperties,integer("shards","Index shards","Configured shard count.")],dataPort("http"),"technology");
add("elasticsearch","Elasticsearch","Data","Search and indexing engine.","data","database",["index-records", "data-access"],[...dbProperties,integer("shards","Index shards","Configured shard count.")],dataPort("http"),"technology");
add("qdrant","Qdrant","Data","Vector similarity search database.","data","database",["vector-search", "data-access"],[...dbProperties,integer("dimensions","Vector dimensions","Configured vector dimension count.")],dataPort("http"),"technology");
add("milvus","Milvus","Data","Vector index and similarity search engine.","data","database",["vector-search", "data-access"],[...dbProperties,integer("dimensions","Vector dimensions","Configured vector dimension count.")],dataPort("grpc"),"technology");
add("chroma","Chroma","Data","Vector collection and similarity search storage.","data","database",["vector-search", "data-access"],[...dbProperties,textProperty("collection","Collection","Configured collection name.")],dataPort("http"),"technology");
add("redis","Redis","Data","In-memory data structure store used for caching or durable data.","data","cache",["cache-values", "data-access"],[...dbProperties,choice("eviction","Eviction","Configured eviction policy.",["no-eviction","lru","lfu"])],dataPort("redis"),"technology");
add("memcached","Memcached","Data","In-memory cache service.","data","cache",["cache-values", "data-access"],[...dbProperties,optionalQuantity("item-ttl","Item TTL","Configured expiration duration.","s")],dataPort("memcached"),"technology");
add("minio","MinIO","Storage","S3-compatible object storage model.","storage","blob-storage",["store-objects", "retain-data"],[...storageProperties,integer("storage-nodes","Storage nodes","Configured storage node count.")],dataPort("s3"),"technology");
add("s3-compatible","S3-compatible object store","Storage","Object storage accessed through an S3-compatible interface.","storage","blob-storage",["store-objects", "retain-data"],[...storageProperties,booleanProperty("versioning","Versioning","Whether object versioning is configured.")],dataPort("s3"),"generic");
add("filesystem","Filesystem","Storage","File storage on a modeled host or shared mount.","storage","blob-storage",["store-objects", "retain-data"],[...storageProperties,textProperty("mount-path","Mount path","Configured mount path.")],dataPort("file"),"generic");
add("blob-store","Blob store","Storage","Opaque binary object storage.","storage","blob-storage",["store-objects", "retain-data"],[...storageProperties,textProperty("container-name","Container","Configured logical container.")],dataPort("http"),"generic");
add("volume","Persistent volume","Storage","Persistent block or filesystem volume.","storage","blob-storage",["store-objects", "retain-data"],[...storageProperties,choice("access-mode","Access mode","Configured volume access.",["read-write-once","read-write-many","read-only-many"])],dataPort("volume"),"generic");
add("backup","Backup store","Storage","Stores retained recovery copies.","storage","blob-storage",["store-objects", "retain-data"],[...storageProperties,optionalQuantity("backup-interval","Backup interval","Configured backup cadence.","s")],dataPort("backup"),"generic");
add("rabbitmq","RabbitMQ","Messaging","Message broker routing and buffering messages.","messaging","queue",["publish-events", "consume-events"],[...streamProperties,choice("exchange-type","Exchange type","Configured exchange type.",["direct","topic","fanout","headers"])],messagePorts,"technology");
add("kafka","Kafka","Messaging","Distributed event log and replay platform.","messaging","stream",["publish-events", "consume-events"],[...streamProperties,integer("replication-factor","Replication factor","Configured log replication factor.")],messagePorts,"technology");
add("nats","NATS","Messaging","Messaging service with publish/subscribe.","messaging","stream",["publish-events", "consume-events"],[...streamProperties,booleanProperty("jetstream","JetStream","Whether persistent streams are configured.")],messagePorts,"technology");
add("pulsar","Pulsar","Messaging","Topic-based message and event platform.","messaging","stream",["publish-events", "consume-events"],[...streamProperties,textProperty("subscription","Subscription","Configured logical subscription.")],messagePorts,"technology");
add("redis-streams","Redis Streams","Messaging","Append-only stream and consumer group model.","messaging","stream",["publish-events", "consume-events"],[...streamProperties,textProperty("consumer-group","Consumer group","Configured consumer group name.")],messagePorts,"technology");
add("event-bus","Event bus","Messaging","Routes modeled events to subscribers.","messaging","stream",["publish-events", "consume-events"],[...streamProperties,textProperty("topic-pattern","Topic pattern","Configured topic selector.")],messagePorts,"generic");
add("linux-host","Linux host","Platform","Host with a Linux operating system.","platform","runtime",["host-workloads", "configure-resource"],[...runtimeProperties,integer("cpu-cores","CPU cores","Configured core count.")],[],"technology");
add("kubernetes-cluster","Kubernetes cluster","Platform","Cluster managing containerized workloads.","platform","runtime",["host-workloads", "configure-resource"],[...runtimeProperties,integer("node-count","Nodes","Configured cluster node count.")],[],"technology");
add("kubernetes-pod","Kubernetes pod","Platform","Scheduling unit for containers.","platform","runtime",["host-workloads", "configure-resource"],[...runtimeProperties,textProperty("namespace","Namespace","Configured namespace.")],[],"technology");
add("kubernetes-service","Kubernetes service","Platform","Stable network endpoint for selected workloads.","platform","runtime",["host-workloads", "configure-resource"],[...runtimeProperties,choice("service-type","Service type","Configured Kubernetes Service type.",["cluster-ip","node-port","load-balancer"])],reqPorts,"technology");
add("serverless-runtime","Serverless runtime","Platform","Managed runtime for on-demand workloads.","platform","runtime",["host-workloads", "configure-resource"],[...runtimeProperties,integer("concurrency-limit","Concurrency limit","Configured execution limit.")],[],"generic");
add("network-segment","Network segment","Platform","Logical network isolation and connectivity.","platform","runtime",["host-workloads", "configure-resource"],[...runtimeProperties,textProperty("cidr","CIDR","Configured network range.")],[],"generic");
add("identity-provider","Identity provider","Security","Issues identity assertions and manages authentication.","security","policy",["authenticate", "enforce-policy"],[auth,textProperty("issuer","Issuer","Configured issuer identifier."),latency],reqPorts,"generic");
add("oidc-gateway","OAuth/OIDC gateway","Security","Applies token-based access policy to requests.","security","policy",["authorize", "enforce-policy"],[auth,textProperty("audience","Audience","Configured token audience."),latency],reqPorts,"generic");
add("vault","Secrets vault","Security","Stores and controls access to secret references; never paste secret values.","security","policy",["manage-secrets", "enforce-policy"],[auth,optionalQuantity("lease-ttl","Lease TTL","Configured credential lifetime.","s"),latency],reqPorts,"generic");
add("firewall","Firewall","Security","Applies network traffic rules.","security","policy",["filter-traffic", "enforce-policy"],[auth,choice("default-policy","Default policy","Configured default rule.",["allow","deny"]),latency],reqPorts,"generic");
add("trust-boundary","Trust boundary","Security","Represents a logical security boundary.","security","policy",["separate-contexts", "enforce-policy"],[auth,textProperty("policy-name","Policy reference","Non-secret policy identifier."),latency],[],"generic");
add("key-management","Key management service","Security","Models lifecycle and access for cryptographic keys, not key material.","security","policy",["manage-keys", "enforce-policy"],[auth,optionalQuantity("rotation-period","Rotation period","Configured key rotation period.","s"),latency],reqPorts,"generic");
add("prometheus","Prometheus","Observability","Collects time-series metrics.","observability","telemetry",["collect-metrics", "observe-system"],[...telemetryProperties,textProperty("scrape-target","Scrape target","Modeled target reference.")],reqPorts,"technology");
add("grafana","Grafana","Observability","Visualizes telemetry from configured data sources.","observability","telemetry",["visualize-metrics", "observe-system"],[...telemetryProperties,textProperty("datasource","Data source","Configured data source identifier.")],reqPorts,"technology");
add("opentelemetry","OpenTelemetry collector","Observability","Receives and forwards telemetry signals.","observability","telemetry",["collect-telemetry", "observe-system"],[...telemetryProperties,choice("signal","Signal","Configured telemetry kind.",["traces","metrics","logs"])],reqPorts,"technology");
add("jaeger","Jaeger","Observability","Distributed trace storage and query model.","observability","telemetry",["query-traces", "observe-system"],[...telemetryProperties,optionalQuantity("trace-retention","Trace retention","Configured trace retention.","s")],reqPorts,"technology");
add("log-store","Log store","Observability","Stores searchable log records.","observability","telemetry",["store-logs", "observe-system"],[...telemetryProperties,capacityInput],reqPorts,"generic");
add("log-agent","Log agent","Observability","Reads and forwards configured log streams.","observability","telemetry",["forward-logs", "observe-system"],[...telemetryProperties,textProperty("source-pattern","Source","Configured source pattern.")],reqPorts,"generic");
add("git-repository","Git repository","Delivery","Version-controlled source repository.","delivery","pipeline",["store-source", "deliver-software"],[textProperty("branch","Branch","Configured default branch."),auth],[],"technology");
add("ci-runner","CI runner","Delivery","Executes configured pipeline jobs.","delivery","pipeline",["execute-builds", "deliver-software"],[integer("concurrency","Concurrency","Configured simultaneous jobs."),auth],[],"generic");
add("ci-pipeline","CI pipeline","Delivery","Models automated build and delivery stages.","delivery","pipeline",["coordinate-builds", "deliver-software"],[textProperty("trigger","Trigger","Modeled pipeline trigger."),auth],[],"generic");
add("container-registry","Container registry","Delivery","Stores container images and manifests.","delivery","pipeline",["store-images", "deliver-software"],[capacityInput,auth],[],"generic");
add("artifact-store","Artifact store","Delivery","Stores versioned build artifacts.","delivery","pipeline",["store-artifacts", "deliver-software"],[retentionInput,auth],[],"generic");
add("airflow","Airflow DAG","Data & AI","Scheduled workflow and task dependency model.","data-ai","pipeline",["schedule-tasks", "process-data"],[textProperty("schedule","Schedule","Configured workflow schedule."),latency],reqPorts,"technology");
add("spark","Spark","Data & AI","Distributed data processing engine.","data-ai","batch-transform",["batch-processing", "process-data"],[integer("executors","Executors","Configured executor count."),latency],reqPorts,"technology");
add("flink","Flink","Data & AI","Stream processing engine.","data-ai","batch-transform",["stream-processing", "process-data"],[integer("parallelism","Parallelism","Configured task parallelism."),latency],reqPorts,"technology");
add("etl-stage","ETL stage","Data & AI","Extracts, transforms or loads data.","data-ai","batch-transform",["transform-data", "process-data"],[choice("stage","Stage","Configured stage role.",["extract","transform","load"]),latency],reqPorts,"generic");
add("model-inference","Model inference","Data & AI","A modeled endpoint executing inference.","data-ai","request-handler",["run-inference", "process-data"],[textProperty("model-id","Model identifier","Configured model reference, not a benchmark."),latency],reqPorts,"generic");
add("vector-search","Vector search service","Data & AI","Retrieves items by vector similarity.","data-ai","request-handler",["vector-search", "process-data"],[integer("top-k","Top K","Configured result limit."),latency],reqPorts,"generic");
add("external-llm","External LLM","Data & AI","Models an external language-model dependency; no integration is performed.","data-ai","external",["generate-text", "process-data"],[integer("context-limit","Context limit","User-entered token limit assumption."),latency],reqPorts,"generic");
add("modeled-agent","Modeled AI agent","Data & AI","Models an orchestration component; does not execute tools.","data-ai","pipeline",["orchestrate-tasks", "process-data"],[integer("step-limit","Step limit","User-modeled orchestration bound."),latency],reqPorts,"generic");
add("third-party-api","Third-party API","Structure","External API dependency with user-entered contract assumptions.","external","external",["integrate", "request-external-data"],[auth,latency],reqPorts,"generic");

export const expandedCatalog:Definition[]=entries.map(e=>({
  id:"systemarch.core/"+e.slug,version:"1.0.0",name:e.name,category:e.category,description:e.description,kind:e.kind,
  properties:e.properties,capabilities:e.capabilities,defaultInterfaces:e.ports??[],
  visualRef:{id:"systemarch.visual/"+e.category.toLowerCase().replace(/[^a-z0-9]+/g,"-"),version:"1.0.0"},
  provenance:{source:"builtin"},structuralProfile:{kind:e.structural},behaviorProfile:{kind:e.behavior},
  quantitativeProfile:{kind:"explicit-inputs",inputs:e.properties.flatMap(p=>p.type==="quantity"?[{propertyKey:p.key,unit:p.unit}]:[])},
}));
