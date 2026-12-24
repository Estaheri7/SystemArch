# Simulation

A simulation calculates what follows from the assumptions you enter. It never contacts a system, and it does not predict real performance.

There are two kinds of scenario. Both follow a flow from Engineering and are saved with the project.

## Following a path

A path scenario answers the questions a flow leaves open: which branch a decision takes, how often a loop repeats, and which steps fail or time out. The trace lists each step and the step that caused it. If an answer is missing, the trace stops there and says what is missing. An action without a stated result is assumed to succeed, and the trace marks the assumption.

## Running a load

A load scenario adds arrivals, a seed, a duration, and a profile for every component the flow reaches. Problems block the run. Nothing is filled in for you.

| Profile | Behavior |
| --- | --- |
| Service | Handles a fixed number of requests at once. Others wait in arrival order; when the waiting room is full, new ones are refused. |
| Cache | After the lookup, a valid entry answers at once. Otherwise the request goes to the origin, and a success fills the cache. The entry used longest ago is evicted first. Requests that miss together each reach the origin. |
| Load balancer | Takes turns between enabled targets, sorted by ID. |
| Broker | Holds messages in order for one consumer. A full broker refuses or drops new messages. The publisher continues as soon as a message is accepted. A failed message is not delivered again. |

With an environment selected, a service's capacity is multiplied by its replicas there.

### Rules

- Time is counted in whole microseconds. Finer values are rounded to the nearest one, and the preflight says so.
- Events at the same time run in the order they were scheduled. Faults come first, then arrivals.
- A timeout covers one attempt, including its network delay. A later completion of that attempt never counts as a success. Depending on the service, the abandoned work continues or stops.
- A retry follows any refusal, failure or timeout, up to the limit you set. The wait before retry *n* is the first wait × growth^(*n*−1), plus the random part.
- After the last attempt, a request takes the step's timeout path, or its failure path. Without either it fails. A recovery step clears an earlier failure.
- A join waits for every parallel path. The request fails if one of them failed.
- A disabled component refuses new work. Its accepted work either finishes or fails, as you choose. Waiting work resumes after recovery. A slower service affects only work that starts during the fault. Cache entries survive a fault.
- Random values come from Mulberry32. Arrivals use the seed; each request uses its own sequence. The same input and engine version give the same result hash.

### Results

- **Completed**: every request and message finished. Only these runs can pass or fail a check. A check can name the load scenario that measures it; without one, every load run does.
- **Truncated**: the duration or event limit was reached first.
- **Incomplete, failed, canceled, interrupted**: there is no usable result. Runs stop after 60 seconds of real time, and a run does not survive a server restart.

Latency covers successful requests only. Percentiles use the nearest rank. Throughput is successes divided by the whole run duration. Utilization is busy time divided by all slot time, including time spent disabled.

Limits: 1,000,000 events, 100,000 requests, 100,000 trace entries, 24 hours, 10,000 waiting per component, 100 faults, 20 values per sweep, 8 waiting simulations and 500 saved runs per project. A shortened trace does not affect the numbers.

### Not supported

Receive steps in a load run, redelivery, several consumers for one broker, overlapping faults on one component, and failing accepted work in anything but a service. The preflight blocks these. Recovery paths are ignored with a note; use a recovery step. A channel that declares at-least-once or exactly-once delivery also gets a note, because a run never repeats a failed message.

### An example to check by hand

One service step, arrivals at 0, 1 and 2 ms, one request at a time, a fixed 5 ms service time, room for 2 waiting, and a 20 ms duration. By the rules above, requests finish at 5, 10 and 15 ms. Their latencies are 5, 9 and 13 ms: mean 9 ms, p95 13 ms. Throughput is 150 per second and utilization 75%. With room for only 1 waiting, the third request is refused at 2 ms.
