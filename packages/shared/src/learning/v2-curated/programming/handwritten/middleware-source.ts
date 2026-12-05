// 中间件与源码 · 手写教案
// name 必须与 programs.ts 从 M0-M6 目录模板生成的课程名完全一致。
import type { ProgrammingCourseSeed } from '../shared.js';

const track = 'P14 · 独立语言课程';

const m0Stage = 'Kafka 日志、分区与最小生产消费';
const m0Name = (topic: string) => `中间件源码 · ${m0Stage}：${topic}`;

export const HANDWRITTEN_MIDDLEWARE_SOURCE_M0_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: m0Name('topic、partition、offset 和 segment'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已能启动本地容器并执行 Kafka 命令行工具，知道 topic 与 broker 是不同运行实体。',
    goal: '能解释 Kafka partition 日志、offset 与 segment 文件之间的对应关系，并用命令行证据区分逻辑消息位置和磁盘文件边界。',
    guidedPractice: '在教师环境中创建三分区 topic，用 kafka-console-producer.sh 写入带 key 的记录，再用 kafka-get-offsets.sh 和 kafka-log-dirs.sh --describe 对照各分区末偏移与日志目录文件。',
    independentPractice: '独立创建一个三分区 topic，写入至少二十条记录，制作 topic/partition/offset/segment 对照表，并说明滚动后旧 segment 删除为何不会改变已有 offset。',
    commonErrors: [
      '把 offset 当成整个 topic 共用的消息编号，跨 partition 比较大小后误判消息先后。',
      '把删除旧 segment 等同于清空 offset 空间，忽略新记录仍从分区末尾继续编号。',
    ],
    sourceRefs: [
      'Apache Kafka Documentation: Design. https://kafka.apache.org/documentation/#design',
      'Apache Kafka source: core/src/main/scala/kafka/log/UnifiedLog.scala. https://github.com/apache/kafka/blob/trunk/core/src/main/scala/kafka/log/UnifiedLog.scala',
    ],
    steps: [
      ['分区日志模型', 'Kafka 每个 topic 按 partition 拆成独立追加日志，leader 在新记录写入时分配 partition 内单调递增的 offset，offset 不是全局消息编号。segment 以 baseOffset 命名 .log、.index 和 .timeindex 文件，segment.bytes 决定何时滚动新文件；可用 kafka-log-dirs.sh --describe 观察目录。若跨 partition 比较 offset，就会把完全不同日志流误排先后；验证时必须保存 topic、partition、offset 三元组，同时把 leader、文件路径与校验结果写入证据，并保留 broker 标识与分区目录时间戳。', '位置只在分区内有意义'],
      ['活跃与旧 segment', '当前可写的 active segment 接收追加，达到 segment.bytes 或按时间与索引条件滚动后变成只读旧文件，删除策略针对整段文件而不是单条记录。索引只映射相对偏移，最终数据仍从 .log 读取；用 kafka-configs.sh --describe --entity-type topics --entity-name 查看覆盖配置。误删 active segment 或直接把文件复制回去会破坏 recovery 状态，验证应比较滚动前后目录名与分区 log-end-offset。', '滚动单位是整段文件'],
      ['创建 topic 与核验元数据', 'kafka-topics.sh --bootstrap-server localhost:9092 --create --topic orders.v1 --partitions 3 --replication-factor 3 会登记分区与副本分配，--describe 输出 leader、replicas、isr 和 TopicId。分区数创建后增加只会改变新 key 的散列落点，不会重排旧消息；先把命令、TopicId、各 leader 和 isr 保存为证据。若只看到命令成功而不核对副本分布，可能在线下环境拿到单副本 topic 却以为具备复制能力，并逐分区核对副本落点与可用性。', '命令成功还要核对 ISR'],
      ['生产、拉取与位置对照', 'console producer 设置 parse.key=true 后，每行 key<Tab>value 会被 key 分区器路由；console consumer 添加 print.key=true、print.partition=true 和 print.offset=true 后，可在终端直接看到实际落盘位置。消费 read_uncommitted 与 read_committed 的可见上界不同，事务未提交记录可能已占 offset。验证应有计划写入 key、预期分区、实际分区与 offset 四列，任何一行不一致都回到分区器和副本状态排查，并保存消费组最终提交位置。', '终端输出要对上分区分录'],
      ['保留策略的失败边界', 'retention.ms、retention.bytes 或 cleanup.policy 触发后，broker 删除不再需要的旧 segment，consumer 仍看到 offset 空洞而不会要求旧文件必须存在。可用 kafka-configs.sh --alter 临时收紧 retention.ms，再等待日志清理并对比目录；不要把 offset 空洞当消息丢失，也不要在业务仍需回溯时只依赖短保留。验证应记录 last stable offset、日志起始 offset 和实际保留时长，并记录保留窗口的实际边界。', 'offset 连续不代表文件保留'],
    ],
  },
  {
    name: m0Name('producer、broker、consumer 运行拓扑'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '已完成 topic、partition 与 offset 课时，能读懂 Kafka describe 输出中的 leader 和 isr。',
    goal: '能画出客户端元数据发现、leader 写入与 consumer fetch 的运行拓扑，并通过 broker 掉线实验说明哪一段连接和元数据需要重新建立。',
    guidedPractice: '启动三 broker Compose 环境，用 kafka-metadata-quorum.sh --describe 和 kafka-topics.sh --describe 画出 controller、broker、leader、follower、producer 和 consumer 的关系，再停止一个非 leader broker 观察元数据变化。',
    independentPractice: '独立停止一个 leader broker，记录 producer 重试、consumer 重新发现 leader 与 ISR 变化的日志，恢复 broker 后给出一次写入和消费均成功的证据。',
    commonErrors: [
      '把 bootstrap.server 当成唯一 broker，不知道客户端会先从它取得完整元数据再连接分区 leader。',
      '只检查 broker 进程是否存活，不核对客户端实际连接的分区 leader 与副本状态。',
    ],
    sourceRefs: [
      'Apache Kafka Documentation: Broker Configs. https://kafka.apache.org/documentation/#brokerconfigs',
      'Apache Kafka Documentation: Kafka Connect and clients architecture. https://kafka.apache.org/documentation/',
    ],
    steps: [
      ['角色与职责分离', 'Kafka 集群中 broker 保存分区副本并服务客户端，controller 负责分配 leader、维护 ISR 与执行故障转移，producer 和 consumer 都是通过网络主动连接的客户端。KRaft 模式下可用 kafka-metadata-quorum.sh --describe 查看 controller quorum 与当前 leader；若把 controller 当消息代理或把客户端状态存到 broker 外，就会误判故障责任。验证应分别记录进程、监听端口和集群元数据，而非只看容器处于 running。', '先分清代理与协调者'],
      ['元数据发现链路', 'producer 从 bootstrap.server 列表中任一可达地址发送 Metadata 请求，得到 topic 分区、leader、replica 和 epoch 后，才把 Produce 请求发送给对应 leader。bootstrap 地址失效但普通 broker 仍可达时，客户端未必立即恢复，因为初始发现入口已经断开；验证应同时关闭一个 bootstrap 地址并确认剩余地址可用。若日志只显示连接超时，就要区分发现失败、leader 迁移和认证失败三种边界。', '启动地址不是固定写入点'],
      ['Produce 请求路径', 'producer 把同分区 record 聚合进 RecordAccumulator，Sender 线程依据元数据选择 leader，再把 batch 交给 NetworkClient；broker 校验 CRC、幂等序列和大小后追加分区日志。max.request.size 与 broker message.max.bytes 不匹配时会出现客户端可发出但 broker 拒收的边界，必须同时查看两端配置。验证可在 producer 日志中记录 batch 大小、目标 leader、acks 结果和 broker 返回错误码，并保存每次回调的目标节点，在重试时确认新 leader 与旧回调不会混淆。', '发送是批处理与网络状态机'],
      ['Fetch 请求路径', 'consumer 先加入消费组或按独立订阅规则获取分配，再向分区 leader 发送 Fetch；broker 返回记录、高水位和 leader epoch，客户端推进本地 position。fetch.max.bytes、max.partition.fetch.bytes 与 max.poll.records 共同决定单次拉取和业务处理规模，任一配置过小都会让吞吐停留在网络往返上。验证要对比 position、committed offset 与 partition log-end-offset，同时记录响应字节和返回记录数量，并保存高水位与位置差额。', '拉取量受多层上限约束'],
      ['Broker 故障注入', '停止一个非 leader broker 后，controller 会把对应副本从 ISR 移除，生产写入仍可继续；若停止 leader，则先等待复制与选举，再让客户端收到新 leader 元数据。用 kafka-topics.sh --describe 对比 Leader 与 Isr 两列，并观察客户端重试日志中的 NOT_LEADER_OR_FOLLOWER。如果 min.insync.replicas 无法满足，验证重点应是 broker 拒绝写入而不是客户端假装成功，并保存切换前后的分区 leader。', '掉线影响取决于角色'],
    ],
  },
  {
    name: m0Name('key、分区和顺序边界'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能创建多分区 topic 并使用带 key 的 console producer 与 consumer。',
    goal: '能解释 key 散列到 partition 的规则，判断哪些业务事件共享顺序，并能设计不会因增加分区而破坏既有顺序假设的消息模型。',
    guidedPractice: '以 orderId 为 key 写入同一订单的创建、支付、取消事件，同时写入无 key 事件，使用 print.partition=true 观察分布，再用 kafka-consumer-groups.sh 记录各分区消费位置。',
    independentPractice: '独立设计订单事件 topic，给出 key 选择、分区数、热点 key 处理与重放方案，并写出增加分区后旧订单顺序仍成立的验证步骤。',
    commonErrors: [
      '以为同一 topic 内所有消息全局有序，忽略跨 partition 的消费顺序无法保证。',
      '上线后直接增加分区却不检查 key 到 partition 的映射变化，导致同一实体事件被拆到多个日志。',
    ],
    sourceRefs: [
      'Apache Kafka Documentation: Producer Configs. https://kafka.apache.org/documentation/#producerconfigs',
      'Apache Kafka source: clients/src/main/java/org/apache/kafka/clients/producer/internals/BuiltInPartitioner.java. https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/producer/internals/BuiltInPartitioner.java',
    ],
    steps: [
      ['key 分区规则', 'Java 客户端对非空 key 使用 murmur2 散列并映射到当前分区数，null key 则采用粘性分区策略在批次间选择分区，减少小批次分散。partitioner.class 可替换实现，但替换后同一 key 可能改道；验证时用相同 key 写入多轮并对比 print.partition 输出。若业务依赖 key 顺序，就必须固定分区器、分区数和序列化字节，不能只比较 Java 对象。', '同一 key 才共享落点'],
      ['分区数是映射参数', '分区映射包含分区总数，创建后从三分区扩到四分区会让部分 key 从旧分区迁到新分区，但历史记录不会搬移。业务若要求同一订单全生命周期有序，应在扩容前切换带版本的新 topic，或者接受旧订单与新订单使用不同路由。命令 kafka-topics.sh --alter --partitions 的返回值只证明元数据改变，不证明消费端排序正确；验证要重放同一 key 并检查它是否跨分区。', '扩容会改变新记录映射'],
      ['实体级顺序设计', 'Kafka 只保证单个 partition 内追加顺序，同一 key 写入同一 leader 的分区后才可按 offset 排序；不同分区之间不存在全局 offset 和跨分区先后。订单事件以 orderId 为 key，商品库存事件则可能以 skuId 为 key，同一分区消费者可顺序处理一类实体。若把两个无关联实体强行放一个全局 key，会制造写入热点；验证应输出实体、分区、offset 和事件时间四列。', '顺序绑定实体与分区'],
      ['热点 key 与倾斜观测', '只有一个高流量 key 时，所有同 key 记录只能进入一个 partition，单分区磁盘和 leader CPU 会成为瓶颈，增加 broker 也无法分散。kafka-consumer-groups.sh --describe 可看各分区 lag，kafka-log-dirs.sh --describe 可看副本大小；若只增加分区而不拆分实体，热点不会消失。验证要按分区比较 offset 增量，同时比较副本磁盘占用与 leader 负载，而不是只看 topic 总吞吐，再按分区核对生产速率与消费速率是否匹配。', '总吞吐会掩盖单分区热点'],
      ['顺序故障演练', '写入订单 A 的十条事件，随机停止一次 producer 后重跑，再消费并检查 A 是否仍只落在一个分区且 offset 单调。随后创建一个新 key 并观察可落其他分区；若业务端用全局时间排序，就会看到跨分区交错，这是设计边界而不是 Kafka 丢序。验收应同时证明单实体顺序、不同实体并行和扩容后旧数据不迁移三件事。', '先证明边界再声明有序'],
    ],
  },
  {
    name: m0Name('消费组、位移和重复消费'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '能运行 console consumer，并理解 partition 内 offset、日志末尾位置和 consumer group 的区别。',
    goal: '能说明 consumer group 分配、committed offset 与业务处理提交之间的顺序，并构造一次可解释的重复消费。',
    guidedPractice: '使用两个消费者组成同一 group 消费三分区 topic，通过 kafka-consumer-groups.sh --describe 记录 member、current-offset、log-end-offset 和 lag，再停止一个消费者观察分区重新分配。',
    independentPractice: '设计一个先写数据库再提交 offset 的消费程序，在两步之间强制终止进程，记录重启后的重复记录，并用业务唯一键实现幂等。',
    commonErrors: [
      '把 committed offset 当成最后一条已处理消息的位置，忽略它通常表示下一条要读取的位置。',
      '先提交 offset 再执行业务写入，进程崩溃后消息已不可重读，形成静默丢处理。',
    ],
    sourceRefs: [
      'Apache Kafka Documentation: Consumer Configs. https://kafka.apache.org/documentation/#consumerconfigs',
      'Apache Kafka Documentation: Consumer Design. https://kafka.apache.org/documentation/#design_consumer',
    ],
    steps: [
      ['消费组是一组订阅者', '同一 group.id 下，每个 partition 在稳定状态下只分配给一个 consumer，多出的 consumer 处于空闲；不同 group 各自维护位移并可重复读取同一条记录。kafka-consumer-groups.sh --describe --group 显示分配与 lag，--state 显示稳定或 rebalance 状态。若把 group 当作消息去重器，就会误解不同组各自消费的事实；验证必须记录 memberId、分区和 group 三列，并观察成员退出后的重新分配。', '组内分担而非共享删除'],
      ['committed offset 的语义', 'broker 在 __consumer_offsets 内保存每个 group、topic、partition 的提交位置，consumer 下次从该位置继续读取；提交值通常是下一条待读 offset。auto.offset.reset 只在没有有效提交或提交超界时生效，earliest 与 latest 不会修复一个仍在保留范围内的旧提交。验证可用 --reset-offsets --dry-run 先预览，再从实际读取结果核对下一次读取的首条位置，然后决定是否重放或跳过。', '提交的是下一步位置'],
      ['处理与提交的时序', '先处理业务副作用再提交 offset 得到至少一次语义：进程在副作用完成后、提交前崩溃，重启会重复处理；先提交再处理则可能丢失副作用。业务应把幂等键写入与业务结果同一数据库事务，提交 offset 放在成功之后。日志要同时记录 partition、offset、业务键和事务结果，重复消费才有可验证依据。', '提交顺序决定重复或丢失'],
      ['组协调与分配观察', 'consumer 发送 JoinGroup 后由 GroupCoordinator 选 leader，组内 leader 计算分配，members 在 SyncGroup 获得分区；成员心跳中断或处理超时会触发 rebalance。可用 kafka-consumer-groups.sh --members --verbose 查看 clientId、host 和分配。若只看 lag 不看组状态，会把 rebalance 中暂时停顿误判成消费者吞吐不足。消费者成员变化时先读 generation、memberId 与 assignment，再判断分区是否已移交，不能只看进程是否在线，还要保存分配前后分区清单与提交代次编号。', '分配由协调者与组长完成'],
      ['重复消费故障注入', '模拟处理器在数据库提交成功后、Kafka offset 提交前抛异常，下一轮 poll 会重新拿到同一 partition 和 offset。验证应证明第二次处理命中唯一键并返回已处理，而不是再次扣款或重复发货；随后提交新 offset 并观察 lag 归零。若只在消费端内存去重，重启后仍会重复，边界应明确写在数据库中。', '幂等落在持久化边界'],
    ],
  },
  {
    name: m0Name('最小生产消费与故障注入'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已完成本阶段前四课，会创建多分区 topic、生产带 key 的消息并查询消费组 lag。',
    goal: '能独立搭建一条三节点 Kafka 生产消费链，注入 broker 下线与消费者停顿，并用 offset、ISR 和 lag 解释结果。',
    guidedPractice: '按课程 Compose 文件启动三 broker，创建 replication-factor=3 的 orders.v1，写入一百条订单事件，通过 app 消费并记录正常链路的 TopicId、leader、offset、lag 与耗时。',
    independentPractice: '独立完成一次故障演练：停止 follower、停止 leader、暂停消费者再恢复，保存三组时间线证据，并说明哪些请求失败可以被自动重试，哪些必须业务幂等。',
    commonErrors: [
      '只观察 producer 返回成功，不检查 replication-factor、isr 与 min.insync.replicas 是否允许故障后继续写。',
      '故障恢复后直接清空 consumer group 重来，丢失原始 offset 与 lag 证据，无法判断是否重复处理。',
    ],
    sourceRefs: [
      'Apache Kafka Quickstart. https://kafka.apache.org/quickstart',
      'Apache Kafka Documentation: Basic Operations. https://kafka.apache.org/documentation/#basic_ops',
    ],
    steps: [
      ['搭建三节点链路', '三个 broker 必须使用不同 broker.id、监听地址和日志目录，client 的 bootstrap.server 至少列出两个节点；topic 以 --replication-factor 3 创建后，describe 的每个 partition 应有三份 replica。先记录主题配置、容器健康与 metadata quorum，再开始业务写入。若日志目录复用或 broker.id 冲突，节点会启动失败；验证应逐项检查 broker.id、listener、log.dirs 和 TopicId，并保存副本分配以便故障时对照，同时记录日志目录归属。', '拓扑证据先于压测'],
      ['正常生产与消费', 'producer 以 orderId 为 key、启用 acks=all，consumer 按固定 group 拉取并在业务事务成功后同步提交，用 --describe 把 current-offset 与 log-end-offset 相减得到 lag。写入一百条后先确认分区分布，再逐条核对业务幂等结果和最终 lag=0。若只统计 producer send 调用次数，无法发现 broker 拒收或异步回调失败；验证要以 broker 可见 offset 和消费结果为准，并保留每个分区的首末位置。', '发送回调与消费结果同验'],
      ['暂停消费者制造积压', '停止 consumer 进程但保留 group，继续生产同 key 事件，kafka-consumer-groups.sh --describe 会显示 log-end-offset 上升而 current-offset 不动。记录每分钟 offset 增量和磁盘增长，再恢复 consumer 测量追平时间；若生产速率高于消费能力，积压会持续扩大。边界是停 consumer 不影响 broker 写入，但磁盘保留和分区顺序仍限制恢复上限，还要记录恢复时每分钟的追平速度。', 'lag 是生产与消费速度差'],
      ['follower 下线边界', 'docker compose stop 一个 follower 后，isr 从三个变两个，若 min.insync.replicas=2 且 acks=all，写入仍可确认；如果同时再停一个副本，broker 应返回 NOT_ENOUGH_REPLICAS 类错误而不是继续持久化。用 describe 和 producer 回调码记录两个阶段，恢复 follower 后等待 ISR 回补。验证要看副本实际追上并重新进入 isr，不能只看容器重新 running，同时保存 ISR 变化与回调错误码，并在恢复后再次比较副本末位置与服务端日志。', '复制余量决定写可用性'],
      ['leader 下线与恢复验收', '停止当前 leader 后，controller 在可用副本中选出新 leader，客户端收到元数据变更并重试；短窗口内可能出现未知结果，因此业务必须用 orderId 与事件序号幂等。恢复后核对 Isr、各副本 log-end-offset 和消费者最终结果，提交故障前、中、后三段时间线。若恢复动作只凭界面绿色，不验证重复消息和 lag，就不能证明链路恢复。', '恢复要覆盖数据一致性'],
    ],
  },
];

const m1Stage = 'Kafka Producer、Consumer 与复制源码';
const m1Name = (topic: string) => `中间件源码 · ${m1Stage}：${topic}`;

export const HANDWRITTEN_MIDDLEWARE_SOURCE_M1_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: m1Name('RecordAccumulator、Sender 和 NetworkClient'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已理解 Kafka producer 需要先获取分区 leader 元数据，并能阅读 Java 线程与队列相关代码。',
    goal: '能沿 send 调用追到 RecordAccumulator、Sender 与 NetworkClient，解释 batching、缓冲阻塞和网络在途请求如何影响发送延迟与吞吐。',
    guidedPractice: '把 batch.size、linger.ms 和 buffer.memory 调成两组对比值，通过 JMX 记录 buffer-available-bytes、record-queue-time 与 send 延迟，再在源码中定位对应累加器和发送循环。',
    independentPractice: '独立构造小消息高频发送与单消息过大两种负载，分别保存缓冲区阻塞、MaxRequestSize 拒绝和正常批处理的日志证据，并给出配置调整依据。',
    commonErrors: [
      '只增加 batch.size 却保留零 linger，消息仍按很小批次发出，吞吐没有预期变化。',
      '看到 send 返回 future 就认为消息已写入 broker，不检查异步回调中的异常和超时。',
    ],
    sourceRefs: [
      'Apache Kafka source: RecordAccumulator.java. https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/producer/internals/RecordAccumulator.java',
      'Apache Kafka source: Sender.java. https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/producer/internals/Sender.java',
    ],
    steps: [
      ['send 的线程边界', 'KafkaProducer.send 在调用线程完成序列化、分区选择并尝试把 ProducerBatch 追加到对应分区队列，真正的网络发送由单独 Sender 线程执行。future 完成依赖回调与 metadata，不代表调用返回时 broker 已确认；要保留 record 的 topic、partition 和异常回调。若业务在线程内无限等待 future，就可能在 broker 故障时拖垮请求线程，验证应记录调用耗时与回调结果的差异。', '入队与确认不是同一时刻'],
      ['RecordAccumulator 批次形态', 'RecordAccumulator 为每个分区维护 deque，ProducerBatch 在 append 时检查剩余容量与 batch.size，batch 满或 linger.ms 到期后才可发送，buffer.memory 限制所有未发送批次总占用。小消息流量越高，批处理节省的网络请求越明显；但 linger 增大会引入等待。验证可同时观察 batch-size-avg 与 record-queue-time-avg，每批大小、等待时间与总占用要一起记录，而不是只看最大吞吐，并记录重试批次的变化趋势。', '批次在容量与等待间形成'],
      ['Sender 与 NetworkClient', 'Sender 周期调用 ready 找出可发送节点，把批次转成 Produce 请求交给 NetworkClient，再 poll 网络并处理响应；max.in.flight.requests.per.connection 限制每连接在途请求数。网络抖动时在途批次占用缓冲，buffer.memory 不足又反过来阻塞调用线程。源码锚点应从 Sender.runOnce 进入 accumulator.drain 与 client.poll，验证时对照 in-flight 指标和异常回调，确认请求确实进入网络，并在断网后核实每个在途批次的最终状态。', '发送循环受连接窗口约束'],
      ['缓冲耗尽的失败边界', '当 producer 发送速度高于 broker 接收或网络恢复速度，累积批次会耗尽 buffer.memory，send 最多等待 max.block.ms，随后抛出缓冲区超时。此错误发生在客户端入队阶段，消息未必到 broker；盲目重试同一条可能造成重复。验证应先重放回调失败事件，检查 buffer-available-bytes 与 broker 错误，再决定退避、增大缓冲或降低生产速率。', '入队超时不等于已落盘'],
      ['参数对照实验', '固定消息大小与条数，第一组 linger.ms=0、batch.size=16KB，第二组 linger.ms=10、batch.size=64KB，逐轮记录 batch-size-avg、compression-rate、request-rate 和 p99 回调延迟。单次压测结果会被 broker 磁盘和网络波动污染，应至少重复三轮；若只改多项参数，就无法指出收益来自等待聚合还是压缩格式。验证结论应给出适用流量边界与不适用条件，同时保留机器规格、消息分布和压缩方式以便复测。', '一次只解释一个变量'],
    ],
  },
  {
    name: m1Name('acks、幂等、重试与事务'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '已能读懂 producer 回调与 leader 副本关系，知道 ISR 和 min.insync.replicas 的含义。',
    goal: '能区分 acks、重试、幂等 producer 与 Kafka 事务各自解决的失败，并设计 read_committed 消费边界。',
    guidedPractice: '分别使用 acks=1 与 acks=all、min.insync.replicas=2 写入，再停止副本观察回调错误；随后启用 enable.idempotence 并复制一条重试日志，最后运行一次 begin/commit 事务并用 read_committed 消费验证。',
    independentPractice: '为一个订单加支付事件设计生产者方案，说明业务唯一键、幂等序列、交易超时、read_committed 消费和外部数据库写入之间仍需哪些去重机制。',
    commonErrors: [
      '认为 acks=all 就等于 exactly-once，忽略重复发送、消费者重放和外部副作用。',
      '开启幂等后又随意修改 max.in.flight 或未检查事务隔离，误以为所有历史重复都能消失。',
    ],
    sourceRefs: [
      'Apache Kafka Documentation: Message Delivery Semantics. https://kafka.apache.org/documentation/#semantics',
      'Apache Kafka source: TransactionManager.java. https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/producer/internals/TransactionManager.java',
    ],
    steps: [
      ['acks 的确认范围', 'acks=0 时客户端不等待 broker 确认，acks=1 只等 leader 写入本地日志，acks=all 还要求当前 ISR 满足 min.insync.replicas 的复制条件。确认范围越大，跨机器耐久性越强但延迟和不可用窗口也越明显；leader 收到后很快掉线时，acks=1 可能丢失尚未复制的数据。验证应同时记录回调码和 describe 的 isr，不能只比较单次延迟与表面吞吐。', '确认范围是耐久性选择'],
      ['重试与未知结果', '网络超时、leader 切换和可重试 broker 错误会触发重试，但客户端可能无法判断上一次 Produce 是否已在 broker 落盘，于是产生重复风险。retries 与 delivery.timeout.ms 限制总尝试窗口，request.timeout.ms 控制单请求等待；无限延长会卡住业务线程。验证应人为断开响应并检查回调状态，再根据业务唯一键识别同一条逻辑事件。', '超时后结果可能未知'],
      ['幂等 producer 序列', 'enable.idempotence=true 让 producer 获得 producerId 与 epoch，并按 partition 方向给记录分配序列号，broker 可识别同一次发送的重试并避免重复追加。开启后客户端会约束相关 acks 与在途请求配置；若 producer 重启，新会话序列状态重建，幂等只覆盖 Kafka 写入而非外部数据库副作用。验证可查看幂等启用配置和 broker 返回，而非只看应用日志。', '幂等只守代理端追加'],
      ['Kafka 事务边界', '带 transactional.id 的 producer 先 initTransactions，再 beginTransaction 写多个分区，commitTransaction 把结果原子标记为已提交，abortTransaction 则让 read_committed 消费者跳过这些记录。消费者 isolation.level=read_committed 只能看到已提交事务，未提交记录会增加 last stable offset。若事务超时或 coordinator 不可达，验证必须记录 abort 与重试，检查 read_committed 的可见位置，而不是把 begin 成功当业务提交，同时核对事务标记与业务结果。', '事务保护 Kafka 内原子可见'],
      ['组合方案验收', '订单消息写入 Kafka 与数据库扣款是两个系统，Kafka 事务无法自动回滚 SQL；常见方案是本地事务加 Outbox，再由幂等 producer 投递，消费端以事件 ID 去重。开启 read_committed 只证明跳过未提交记录，不证明外部副作用只执行一次。验收要注入 producer 重试和 consumer 崩溃，最终核对订单状态、数据库唯一键和 Kafka committed offset 三者一致。', '跨系统仍要靠业务约束'],
    ],
  },
  {
    name: m1Name('Fetcher、订阅状态和位移提交'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能解释 consumer poll、position 与 committed offset，并会使用 kafka-consumer-groups.sh --describe。',
    goal: '能从 Fetcher 的拉取请求走到订阅状态和位移管理，解释 fetch session、拉取上限和 dispatch 顺序如何影响消费吞吐。',
    guidedPractice: '在 KafkaConsumer 源码中跟踪 pollOnce、updateAssignmentMetadataIfNeeded 与 Fetcher.sendFetches 的调用方向，同时抓取 max.partition.fetch.bytes 调整前后的 poll 记录数与处理耗时。',
    independentPractice: '独立构造单分区大记录和多分区小记录两种负载，分别调整 fetch 配置并提交一份证据，说明瓶颈在网络请求数、单条大小还是业务处理。',
    commonErrors: [
      '把 max.poll.records 当作 broker 单次返回上限，不知道 broker 仍受 fetch 字节参数约束。',
      '提交 offset 后立即丢弃处理结果记录，后续失败时无法证明哪条业务消息已被消费。',
    ],
    sourceRefs: [
      'Apache Kafka source: Fetcher.java. https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/consumer/internals/Fetcher.java',
      'Apache Kafka Documentation: Consumer Configs. https://kafka.apache.org/documentation/#consumerconfigs',
    ],
    steps: [
      ['订阅状态与分配', 'KafkaConsumer.subscribe 先登记 topic 模式，Coordinator 完成组成员协商后由 SubscriptionState 保存实际 assignment；assign 则绕过组协调直接指定分区。前者会随 rebalance 改变分区，后者由应用承担全部分配责任。订阅状态还保存 position、paused 与 fetch 选项，定位问题时不能只看构造参数。验证应打印 assignment 与 position，并保留 poll 前后实际变化，同时确认撤销分区后位置未被错误重置。', '订阅与手写分配不同'],
      ['Fetcher 拉取循环', 'poll 期间 Fetcher 根据 position、fetch 配置与已暂停分区组装 Fetch 请求，broker 返回记录、高水位与分区状态，客户端再按分区放入待处理队列。fetch.min.bytes 和 fetch.max.wait.ms 控制 broker 等待，fetch.max.bytes 与 max.partition.fetch.bytes 限制响应规模；大 record 仍可能超限。验证要记录请求时间与 returned records，并对照业务处理耗时，不能把业务处理慢误归因于 broker，还要记录高水位、位置和完成数差异。', '拉取受时间与字节共同限制'],
      ['fetch session 复用', 'Kafka 使用增量 FetchSession 让后续请求只携带变化分区，减少订阅很多 topic 时的请求体积；metadata 版本变化或缓存失效会触发完整请求。max.in.flight.requests.per.connection 对 consumer 默认较小，避免多个响应乱序写入同一 position。若频繁出现完整 fetch 或 session 失效，应检查元数据更新与分区数量，而不是盲目提高 fetch.max.bytes 掩盖元数据抖动，并保存完整请求出现频率。', '会话复用降低元数据成本'],
      ['position 与 commit 分离', 'position 是客户端下一次 fetch 的位置，committed offset 是写回组协调者的可恢复位置；auto.commit.interval.ms 只决定自动提交频率，处理耗时超过间隔时仍可能提交到处理未完成的位置。commitSync 在提交成功后返回，commitAsync 需要回调处理失败且通常不应在回调内同步重试。验证应同时记录 position、committed 与业务事务完成数，并核对失败提交后的重试路径。', '本地进度不等于可恢复进度'],
      ['分发顺序与暂停边界', 'Fetcher 返回按分区有序的数据，但多分区完成记录经 CompletedFetch 分发后，应用看到的是分区内部有序、分区之间交错。暂停某分区只停止新 fetch，不自动清理已返回记录；若在处理逻辑中按全局顺序假设，就会得到错误判断。验证可暂停一个分区继续生产，确认 position 不动且其他分区前进，再恢复后观察 backlog。', '暂停不等于回滚位置'],
    ],
  },
  {
    name: m1Name('ConsumerCoordinator 与 rebalance'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '已完成消费组与位移课时，能读懂 group member、assignment 和 lag 输出。',
    goal: '能解释 FindCoordinator、JoinGroup、SyncGroup 与心跳循环，区分会话超时、处理超时和 cooperative rebalance 的不同故障边界。',
    guidedPractice: '启动两个消费者后滚动重启其中一个，抓取 rebalance 日志中的 generationId、memberId 和 assigned partitions，并结合 group describe 与 JMX 指标画出一次完整再平衡时间线。',
    independentPractice: '独立比较 eager 与 cooperative 分配器在实例滚动重启时的停顿和撤销范围，为订单消费者配置心跳、会话和处理超时并写出容量依据。',
    commonErrors: [
      '把 session.timeout.ms 与 max.poll.interval.ms 混为一谈，忽略后者由业务处理速度决定。',
      '消费者处理线程阻塞导致 poll 停止，却只增加心跳线程参数，最终分区被协调者收回。',
    ],
    sourceRefs: [
      'Apache Kafka source: ConsumerCoordinator.java. https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/clients/consumer/internals/ConsumerCoordinator.java',
      'Apache Kafka Documentation: Consumer Configs. https://kafka.apache.org/documentation/#consumerconfigs',
    ],
    steps: [
      ['协调者发现与加入组', 'consumer 先通过 FindCoordinator 定位 group 对应的 broker，再发送 JoinGroup 声明协议和元数据；协调者选一个成员作为 leader，leader 计算 assignment 并通过 SyncGroup 返回给所有成员。generationId 每次成功再平衡递增，旧 generation 的心跳和提交会被拒绝。验证应从客户端日志抓取 generationId 与 memberId，若只看到 CoordinatorNotAvailable，先查协调者迁移、组状态与分区分配而非业务代码，并关联心跳超时记录。', '加入与同步是两步协商'],
      ['心跳与会话超时', '后台心跳维持成员存活，session.timeout.ms 规定协调者多久没听到心跳就移出成员，heartbeat.interval.ms 应显著小于会话超时以容忍网络抖动。心跳线程健康不代表业务线程已处理完 poll 返回记录；把会话超时设得极短会让 GC 或网络停顿直接触发误踢。验证可在消费者暂停一次心跳并观察组成员消失时间和分区迁移。', '心跳存活只证明线程在线'],
      ['poll 处理超时', 'max.poll.interval.ms 从一次 poll 返回开始计算，到下一次 poll 调用超过阈值即表示处理循环失约，协调者会发起再平衡。批量写数据库、同步 HTTP 或人工断点在循环内执行都可能突破边界；应缩小 max.poll.records 或把耗时任务拆异步并确认消费语义。验证记录每轮处理耗时 p99 与分区撤销日志，不能只看平均耗时。', '业务停顿也会触发再平衡'],
      ['eager 与 cooperative', 'eager 分配器先撤销全部分区再重新分配，期间整组暂停；cooperative 分配器只撤销需要迁移的分区，其他分区继续消费。partition.assignment.strategy 决定客户端协商结果，混用不同策略可能回退到共同支持项。验证滚动重启时应记录每轮 revoked 与 assigned，cooperative 下不应出现所有分区同时停顿，并对照重启前后 lag。', '再平衡范围取决于协议'],
      ['再平衡故障演练', '人为让一个 consumer 阻塞超过 max.poll.interval.ms，观察 group describe 的状态变化与剩余成员接管；恢复后检查重复消费窗口和提交 generation 错误。业务侧应在分区撤销回调中同步持久化可恢复状态，避免迁移时丢批次。验收要同时包含分区正确转移、无越界提交和重复事件可幂等处理三项证据。', '撤销回调承担交接责任'],
    ],
  },
  {
    name: m1Name('UnifiedLog、ReplicaManager、ISR 和高水位'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已完成 Kafka 复制拓扑课时，理解 LEO、leader、follower 与 partition 日志目录。',
    goal: '能沿 UnifiedLog append、ReplicaManager 复制与 ISR 更新解释高水位，判断消费者可见位置和故障转移可能丢数据的边界。',
    guidedPractice: '固定一个 Kafka 源码 tag，在 UnifiedLog.append、Partition.appendRecordsToLeader、ReplicaManager.fetchMessages 与 updateAssignmentAndISR 中标注调用方向，再把 describe 和 JMX 指标对应到日志位置。',
    independentPractice: '独立构造 follower 落后、ISR 收缩和 leader 切换三种场景，记录 LEO、高水位、消费者可见 slot 与恢复后的副本追赶过程。',
    commonErrors: [
      '把 leader 的 LEO 直接当成消费可见位置，忽略高水位会落后于尚未复制完成的日志。',
      '把 ISR 当成永久成员列表，不知道 follower 落后或失联后会收缩，恢复后还需要追平。',
    ],
    sourceRefs: [
      'Apache Kafka source: UnifiedLog.scala. https://github.com/apache/kafka/blob/trunk/core/src/main/scala/kafka/log/UnifiedLog.scala',
      'Apache Kafka source: ReplicaManager.scala. https://github.com/apache/kafka/blob/trunk/core/src/main/scala/kafka/server/ReplicaManager.scala',
    ],
    steps: [
      ['UnifiedLog 追加与 LEO', 'leader 的 UnifiedLog.append 把记录 batch 分配给 offset 区间并追加到当前 active segment，log-end-offset 指向下一条可写位置，物理写入成功不自动等于可被普通消费者读取。源码中 append 还要维护 producer 状态、时间索引和 leader epoch；任何大小或 CRC 校验失败应在写入前拒绝。验证应比较 append 返回区间、目录文件大小和 broker 的 log-end-offset 指标，再核对消费者可见位置。', '写入末尾不是消费上界'],
      ['ReplicaManager 复制路径', 'follower 周期向 leader 发送 Fetch 请求，ReplicaManager 从本地 log 读取并返回数据；follower 追加后推进自己的 LEO，再在后续请求报告已复制位置。leader 据此计算每个副本的 log-end-offset 并决定高水位，复制不是广播推送到所有 follower。验证可用副本 fetch 指标和 describe 的 isr 观察落后副本，不能只凭网络连通或进程存活判断数据已复制。', '副本通过拉取追赶 leader'],
      ['ISR 收缩与恢复', 'follower 在 replica.lag.time.max.ms 内未追上 leader 或因故障无法请求时，controller 可将其移出 ISR；写入是否继续取决于 acks 与 min.insync.replicas。恢复后的 follower 先追到 leader 当前 LEO，再重新进入 ISR，期间普通消费者仍只能读到高水位以内记录。验证要保存 ISR 变化时间与副本 LEO，不能把重新连接直接当成数据一致或副本已追平，还要在追平后再次对比高水位。', 'ISR 是动态复制集合'],
      ['高水位的消费边界', '高水位表示已被所有 ISR 副本复制到的位置，普通消费者通常只能看到高水位以下记录；leader LEO 可能更大，因此 broker 磁盘有数据时客户端也可能暂时读不到。read_committed 还会受 last stable offset 约束，未完成事务会进一步限制可见范围。验证应在低流量环境中对比 LEO、高水位和 consumer position，明确差值来自复制还是事务。', '可见位置受复制与事务限制'],
      ['故障切换与 unclean 边界', '正常 leader 切换从 ISR 中选新 leader，可保留已提交到全体 ISR 的日志；若允许 unclean.leader.election，落后副本也可能成为 leader，未复制数据会被截断。生产环境要同时固定 min.insync.replicas、unclean 开关和 acks，并用受控 broker 下线验证 leader epoch 与日志截断日志。只恢复进程而不检查副本偏移和业务唯一键，无法证明切换没有丢数据，同时还要核对每个分区的末位置。', '选举策略决定数据代价'],
    ],
  },
];

const m2Stage = 'Redis 数据结构、事件循环与持久化';
const m2Name = (topic: string) => `中间件源码 · ${m2Stage}：${topic}`;

export const HANDWRITTEN_MIDDLEWARE_SOURCE_M2_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: m2Name('事件循环与单线程命令模型'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已理解文件描述符、阻塞与非阻塞 IO，能在本地运行 redis-server 与 redis-cli。',
    goal: '能沿 ae.c 的事件循环解释 Redis 命令串行执行、网络读写和定时事件，并用 slowlog 与命令延迟证明阻塞边界。',
    guidedPractice: '启动单实例 Redis，执行 redis-cli monitor 另开终端发送 SET、GET、KEYS 与 SLEEP 类阻塞命令，观察 slowlog get、INFO commandstats 和 PING 延迟变化。',
    independentPractice: '独立构造大 key 扫描与普通 GET 两种负载，记录主线程阻塞期间延迟、slowlog 条目与客户端缓冲增长，并给出把重操作移出在线链路的方案。',
    commonErrors: [
      '把网络 IO 多线程或后台线程当成命令也并行执行，忽略数据修改仍在主线程串行完成。',
      '在生产路径执行 KEYS、全量 HGETALL 或超大 Lua 脚本，导致所有客户端共享同一次长阻塞。',
    ],
    sourceRefs: [
      'Redis source: src/ae.c. https://github.com/redis/redis/blob/unstable/src/ae.c',
      'Redis Documentation: Latency troubleshooting. https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/',
    ],
    steps: [
      ['ae 事件循环骨架', 'Redis 的 aeMain 循环调用 aeProcessEvents，先按最近定时事件计算 wait 时间，再处理已就绪的文件事件与时间事件。ae.c 把 epoll、kqueue 等后端抽象为统一事件表，网络连接可读可写并不等于命令并行；验证可在高并发客户端下查看 INFO clients 与命令延迟。若只根据线程数推断并发，会错判 KEYS 这类长命令的全局影响。', '就绪事件进入同一循环'],
      ['命令解析与客户端缓冲', '客户端数据先进入 query buffer，解析器按 RESP 边界拆出命令，执行结果写入 reply buffer 并在可写事件中回送；单个连接输出积压会消耗内存。CLIENT LIST 的 qbuf 与 omem 字段可分别观察输入和输出压力，CLIENT OUTPUT LIMIT 可触发强制断开。若只查 used_memory，不区分客户端缓冲和大数据结构，会误认为缓存本身泄漏，并错过异常连接。', '连接内存也要单独观测'],
      ['串行命令与阻塞边界', 'Redis 主线程一次执行一条命令，普通 GET/SADD 很快返回，而 KEYS、FLUSHALL、大 ZUNIONSTORE 或长 Lua 会占住事件循环，期间其他连接只能等待。slowlog-log-slower-than 只记录执行时间超阈值的命令，不记录网络排队全部时间；验证应关联 slowlog、PING 延迟和 event loop 指标。边界是阻塞越久，客户端超时与复制延迟越容易同时出现，必须保留同一时间窗的旁路探测。', '一条慢命令拖慢所有连接'],
      ['阻塞命令的挂起机制', 'BLPOP、WAIT 等命令不会在主线程里忙等，而是把客户端挂起到条件满足或超时，随后事件循环继续服务其他连接。它们仍会占用连接与客户端对象，长时间不释放会消耗连接配额；验证用 CLIENT LIST 查看 flags 与 idle，并用超时参数确认客户端返回路径。若把阻塞命令当零成本，连接数升高时会出现资源耗尽而非 CPU 满载。', '挂起释放 CPU 不释放连接'],
      ['延迟实验与修复', '用 redis-cli --latency 建立基线，持续发送 KEYS * 并记录 p99 与 slowlog，再改为 SCAN 游标分批读取，确认延迟峰值下降。SCAN 只保证有限阶段内不阻塞，不保证快照一致性，业务还需处理重复与遗漏边界。验收应保留慢命令、PING 峰值、修改命令和结果正确性四组证据，而不是只写改用 SCAN，还应记录每批扫描数量。', 'SCAN 降低单次停顿'],
    ],
  },
  {
    name: m2Name('dict、listpack、zset 与编码转换'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '会使用 TYPE、OBJECT ENCODING 与 MEMORY USAGE，理解 Redis 键值都指向堆上对象。',
    goal: '能解释 hash 表增量 rehash、listpack 紧凑布局和 zset 双结构切换，并依据 OBJECT ENCODING 与内存数据选择集合编码。',
    guidedPractice: '创建小 hash、小 zset 与小 list，逐一打印 OBJECT ENCODING，再按配置阈值追加元素触发 listpack 到 hashtable 或 skiplist 的转换，记录元素数、内存与命令耗时。',
    independentPractice: '独立为排行榜和字典缓存选择结构，分别构造一万成员 zset 与一万字段 hash，比较 MEMORY USAGE、范围查询和单点更新成本。',
    commonErrors: [
      '以为小集合始终用 listpack，不知道条目数或元素长度超过阈值会转换编码。',
      '把 HGETALL 当成适合任意规模对象的安全读取，忽略编码转换后大字典遍历仍会阻塞主线程。',
    ],
    sourceRefs: [
      'Redis source: src/dict.c. https://github.com/redis/redis/blob/unstable/src/dict.c',
      'Redis Documentation: Redis data types and encodings. https://redis.io/docs/latest/develop/data-types/',
    ],
    steps: [
      ['dict 增量 rehash', 'Redis 字典用两个哈希表承载键值，扩容或缩容时不是一次搬迁全部桶，而是在操作中逐步把旧桶迁移到新表，rehashidx 标记进度。dict.c 的 dictRehash 每次只处理有限桶，避免单次翻倍造成长停顿；负载因子与暂停 rehash 状态影响内存。验证可用 OBJECT ENCODING 与 INFO memory 观察大 hash 转换，不能仅凭条目数断言内存结构。', '迁移分摊到后续操作'],
      ['listpack 紧凑布局', 'listpack 把多个短元素连续编码在一块内存中，省去每个元素的独立分配与指针开销，适合小数量且短值的 hash、list 与 zset。hash-max-listpack-entries 和 hash-max-listpack-value 决定 hash 阈值，list-max-listpack-size 决定 list 边界；超过阈值会改用 dict 或 quicklist。验证应同时改数量和单值长度，确认触发原因不只是一项，并记录 OBJECT ENCODING 的变化，再保存转换前后的内存用量快照。', '紧凑结构换来遍历与分配优势'],
      ['zset 的双结构', '小 zset 可用 listpack 顺序保存成员和分值，超过 zset-max-listpack-entries 或成员长度阈值后转换为 skiplist 加分值字典：字典支持 O(1) 按成员查分，跳跃表支持有序范围与排名。ZRANGE 与 ZSCORE 的复杂度不同，排行榜规模决定是否需要分页与定期裁剪。验证可从 OBJECT ENCODING 看到转换，并用 MEMORY USAGE 对比转换前后同类数据的内存占用。', '小集合紧凑大集合有序索引'],
      ['编码转换边界', '编码阈值是 instance 配置，已有对象达到条目数或最长元素超限时触发转换，部分结构在元素减少后不会自动回到更紧凑编码。切换阈值前应先评估线上最大对象，而不是只按平均值设置；OBJECT ENCODING 是当前事实，不能代表历史写入。验证要记录转换前元素数、最长值、配置值与转换后内存，避免把一次大值写入误判为整体容量增长。', '达到边界后可能不再回退'],
      ['结构与访问方式选型', 'hash 适合按字段更新，zset 适合按分数排名，listpack 适合小对象压缩，dict 适合大量散列字段；没有一种编码同时优化内存、单点访问和范围扫描。线上命令必须把对象规模一并记录，HGETALL、ZRANGE 0 -1 与 LRANGE 0 -1 在大结构上都会产生大回复。验证应以目标规模下的 MEMORY USAGE、命令耗时和客户端 omem 三项共同决定。', '按访问模式而非类型名选'],
    ],
  },
  {
    name: m2Name('过期、淘汰、内存碎片和大 key'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '会读取 INFO memory、TTL 与 MEMORY USAGE，并能解释惰性删除和主动删除的差别。',
    goal: '能分析 Redis 过期扫描、maxmemory 淘汰、RSS 与分配器碎片，并定位大 key 造成的延迟与容量风险。',
    guidedPractice: '设置 maxmemory-policy allkeys-lru 与较小 maxmemory，分批写入带 TTL 的键，记录 used_memory、mem_fragmentation_ratio、evicted_keys，再用 redis-cli --bigkeys 找出大 key。',
    independentPractice: '独立构造“TTL 很多但内存未及时下降”和“单个大 list 删除卡顿”两种场景，分别用 MEMORY STATS、UNLINK 与分批删除验证处理结果。',
    commonErrors: [
      '以为设置 TTL 就会在到期瞬间释放内存，忽略过期采用惰性访问与周期扫描。',
      '只看 used_memory 排除内存问题，不区分 RSS、分配器碎片、复制缓冲与客户端输出缓冲。',
    ],
    sourceRefs: [
      'Redis Documentation: Memory optimization. https://redis.io/docs/latest/develop/tips/memory-optimization/',
      'Redis Documentation: Key eviction. https://redis.io/docs/latest/develop/reference/eviction/',
    ],
    steps: [
      ['被动与主动过期', '读取一个带 TTL 的键时会先检查过期时间，过期即删除并返回空；同时 serverCron 周期抽样过期字典，把过期键逐步清理，避免每秒遍历所有键。抽样强度与 hz 等配置影响回收速度，大量短 TTL 键可能短时间继续占内存。DEL 是同步释放，UNLINK 先把键从命名空间移除再由后台释放大对象；验证可对比过期前后 DBSIZE 与 used_memory。', '到期标记与物理释放分开'],
      ['淘汰策略与 maxmemory', 'maxmemory 达到后按 maxmemory-policy 选择淘汰，noeviction 会让写命令返回 OOM，allkeys-lru、volatile-lru 等策略作用键集合不同，采样近似而非精确全局 LRU。淘汰只对可淘汰键生效，热缓存与持久数据混用同一实例会放大误删风险。验证应在独立测试实例写入超过上限，记录 evicted_keys 与被淘汰键类型，不能在生产实例直接压满。', '淘汰集合决定数据风险'],
      ['RSS、used_memory 与碎片', 'INFO memory 的 used_memory 是分配器记录的逻辑用量，used_memory_rss 是操作系统看到的进程常驻页，二者差异包含 allocator 碎片、共享页和未归还内存。mem_fragmentation_ratio 长期明显大于一且 active_defrag 关闭时，扩容前应考虑重启迁移或主动整理；它小于一通常意味着依赖 swap。验证应结合 MEMORY STATS、进程 RSS 与 maxmemory 判断，而不是只追一个比率并忽略危险阈值。', '分配器与操作系统口径不同'],
      ['大 key 的延迟边界', '大 string、几十万元素 hash 或 list 在读取、删除、序列化和网络回送时都可能长时间占用主线程，CLIENT LIST 的 omem 会显示输出缓冲上升。redis-cli --bigkeys 只按类型抽样，集群要分节点执行，MEMORY USAGE key SAMPLES 可估算单对象成本。验证应先按 key 维度记录元素数与字节数，再在副本或测试实例执行分片读取，避免在线直接全量扫描。', '对象规模比总内存更关键'],
      ['容量与清理演练', '构造一个带大量子项的大 hash，分别测量 DEL、UNLINK 和 HSCAN 分批迁移对 PING 延迟的影响；正确处置是先停止新增、读取副本或分批搬迁，再在低峰释放，不能直接阻塞删除。验收要同时给出内存回落、延迟峰值、数据完整性和失败回滚。若只看到 used_memory 暂时下降，但 RSS 未归还，还需区分 allocator 行为与真实泄漏。', '释放动作也要控制停顿'],
    ],
  },
  {
    name: m2Name('RDB、AOF、复制和故障切换'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '已完成 Redis 事件循环与内存课时，能用 INFO persistence 和 INFO replication 读取基础指标。',
    goal: '能区分 RDB 快照、AOF fsync、异步复制和故障切换各自的持久性窗口，并说明 WAIT 能证明什么。',
    guidedPractice: '启动主从两实例，写入键后执行 WAIT 1 100 与 INFO replication，再关闭从库重连观察 offset；分别触发 BGSAVE 和 appendfsync everysec 配置，记录 INFO persistence 变化。',
    independentPractice: '独立完成一次主库故障切换演练，记录故障前后已确认数据、复制 offset、丢失窗口与恢复步骤，并比较 RDB 与 AOF 配置下的差异。',
    commonErrors: [
      '认为主从复制同步完成，忽略复制默认异步，WAIT 也只确认当前连接到达了指定副本。',
      '把 RDB 快照频率当成零数据丢失保证，没有说明 since last fork 与故障时刻之间的窗口。',
    ],
    sourceRefs: [
      'Redis Documentation: Persistence. https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/',
      'Redis Documentation: Replication. https://redis.io/docs/latest/operate/oss_and_stack/management/replication/',
    ],
    steps: [
      ['RDB 快照与 fork', 'BGSAVE 创建子进程生成某一时刻的数据快照，fork 后写时复制减少父进程阻塞，但大量写入会触发更多页复制和内存增长。save 配置决定自动快照频率，lastsave 与 rdb_last_bgsave_status 可验证完成情况；两次快照之间的写入不在文件中。若把快照文件复制成功当数据完整，必须同时确认 RDB 校验、时间点与之后写入。', '快照只覆盖一个时点'],
      ['AOF 与 fsync 边界', 'AOF 记录写命令，appendfsync always 每次写都同步刷盘，everysec 由后台通常每秒刷盘，no 交给操作系统；Redis 崩溃在未 fsync 窗口时可能丢命令，磁盘故障则取决于日志与副本。AOF rewrite 用临时文件压缩命令，仍要维护重写缓冲才能接上增量。验证应读取 aof_enabled、aof_last_bgrewrite_status 与磁盘错误日志，并用一次受控写入确认刷盘结果。', '刷盘策略就是持久性窗口'],
      ['复制回放与 offset', '从库连主库后先按需全量同步，再从 backlog 发送增量，主从各维护 master_repl_offset，从库上报 lag 与连接状态。复制是异步回放，主库向客户端返回成功不代表从库已应用；WAIT numreplicas timeout 只等待指定数量的连接达到当前写入位置。验证要在主库写后查 INFO replication 与 WAIT 返回值，不能只看到从库 ONLINE，还要核对两边 offset。', '写入成功不等于副本已见'],
      ['故障切换的数据边界', 'Sentinel 或编排层提升从库时，只有已复制到该从库的数据可用；主库突然失联且旧主仍有未复制写入，切换会产生分叉，旧主恢复时必须按新主重建或接受数据丢失。配置 min-replicas-to-write 可限制主库在副本不足时继续接受写，但会牺牲可用性。演练应记录旧主末 offset、新主 offset 和业务唯一键，明确丢失范围。', '提升从库只保已有副本'],
      ['备份恢复验收', '生产备份不能只验证文件存在，应在隔离实例用 redis-check-rdb 或 redis-check-aof 检查后加载，再抽样比对键数量、TTL、关键字段与大对象。恢复时间要包含下载、校验、加载和流量切换，恢复点要写清 RDB 时间或 AOF 末命令。验收至少要证明从空实例恢复到指定时间点、应用重连健康且重复写入被幂等控制。', '恢复演练要验证数据内容'],
    ],
  },
  {
    name: m2Name('缓存穿透、击穿、雪崩和一致性'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '会使用 GET、SET、DEL 与 TTL，理解数据库查询失败和缓存未命中不是同一事件。',
    goal: '能针对不存在键、热点失效、批量过期和数据库更新设计缓存策略，并用指标与一致性实验验证边界。',
    guidedPractice: '在测试服务中模拟不存在的商品 ID、热点键过期和大量同时过期，分别测量数据库 QPS、Redis 命中率与请求延迟，再接入空值缓存、singleflight 和 TTL 抖动。',
    independentPractice: '独立为商品详情设计 cache-aside 流程，注入数据库成功但缓存删除失败的故障，证明最终一致性修复路径和监控告警能够发现陈旧数据。',
    commonErrors: [
      '把不存在的查询也无条件长期空值缓存，未设置短 TTL 或审计，导致新增数据长期不可见。',
      '数据库提交前删除缓存，并发读又把旧值写回，误以为一次 DEL 就完成一致性。',
    ],
    sourceRefs: [
      'Redis Documentation: Client-side caching. https://redis.io/docs/latest/develop/clients/client-side-caching/',
      'Redis Documentation: Keyspace notifications. https://redis.io/docs/latest/develop/keyspace-notifications/',
    ],
    steps: [
      ['穿透与不存在的键', '大量请求查询数据库不存在的 ID 时，缓存永不命中，流量直接落到数据库，这是穿透。可缓存带短 TTL 的空值标记，或在写路径维护 Bloom Filter 先挡住确定不存在的键；Bloom 会误判存在但不会漏掉已写入值。验证应分别测试不存在、刚创建和已删除三类键，确认空值不会阻止真实新增，并记录数据库 QPS。', '空值缓存必须有退出边界'],
      ['击穿与热点重建', '单个热点键过期瞬间，多个请求同时未命中并并发回源，形成击穿。进程内 singleflight 可合并同一 key 的回源，分布式环境可用短锁、租约或 stale-while-revalidate，但锁失效与持锁者崩溃必须处理。验证应制造热点键过期与一百个并发读，确认数据库只承受有限回源，而不是把锁等待变成新的超时雪崩。', '限制回源并发而非只延长 TTL'],
      ['雪崩与 TTL 分布', '大批键在同一时刻过期，或 Redis 集群不可用时，请求会同时压向数据库；给 TTL 加随机抖动、预热热点、设置本地降级与数据库连接池上限可削峰。Redis 故障不应被应用解释为无限回源许可，熔断与排队长度要有限。验证可在测试环境一次删除一批键，记录数据库 QPS、连接池等待和应用 5xx，确认保护阈值能触发。', '失效风暴需要限流兜底'],
      ['cache-aside 一致性', '常见读路径先 GET，未命中查数据库再 SET；写路径先提交数据库再删除缓存。并发读可能在删除前把旧值重新写回，因此删除失败要进入重试队列、Outbox 或由 binlog 驱动失效，不能只打一条日志。对强一致读应直接查主库或使用版本号校验；验证要制造删除失败并观察修复时间，而不是只验证正常写后读。', '删除失败需要可恢复通道'],
      ['指标与故障演练', '监控 keyspace_hits、keyspace_misses、数据库来源 QPS、回源耗时、空值数量、singleflight 合并数与缓存删除失败数，才能区分穿透、击穿和雪崩。演练依次注入不存在 ID、热点过期、Redis 超时和数据库提交后删缓存失败，每项保留前后指标与业务结果。若只观察缓存命中率，低命中可能来自真实冷数据，无法证明故障策略有效。', '故障类型决定修复动作'],
    ],
  },
];

const m3Stage = 'RabbitMQ 路由、确认、死信与流控';
const m3Name = (topic: string) => `中间件源码 · ${m3Stage}：${topic}`;

export const HANDWRITTEN_MIDDLEWARE_SOURCE_M3_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: m3Name('exchange、binding、queue 和路由'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已启动 RabbitMQ Management，能区分 connection、channel、exchange 与 queue。',
    goal: '能解释 exchange 到 queue 的 binding 路由，使用 direct、topic、fanout 与 headers 验证匹配结果，并定位不可路由消息。',
    guidedPractice: '通过 rabbitmqadmin 声明 direct 与 topic exchange、多个 durable queue 和 binding，发布不同 routing key，再用 list_queues 与 get 命令核对每个队列收到的消息。',
    independentPractice: '独立设计订单事件路由，包含精确事件、通配订阅与审计广播，故意发布无匹配 key 的 mandatory 消息并保存返回事件。',
    commonErrors: [
      '把 routing key 当成 queue 名，发布后没有 binding 匹配，却只在应用日志中寻找消费者错误。',
      'topic 通配符写成多个点段后误以为星号可跨任意层级，实际匹配结果为空。',
    ],
    sourceRefs: [
      'RabbitMQ Documentation: Exchanges and routing. https://www.rabbitmq.com/docs/exchanges',
      'RabbitMQ source: deps/rabbit/src/rabbit_channel.erl. https://github.com/rabbitmq/rabbitmq-server/blob/main/deps/rabbit/src/rabbit_channel.erl',
    ],
    steps: [
      ['exchange 是路由器', 'producer 把消息发布到 exchange 并携带 routing key，exchange 根据类型和绑定决定复制到哪些 queue，自身不保存可长期消费的消息。没有匹配队列时消息可能被丢弃，除非设置 mandatory 并处理 basic.return。声明 exchange、queue 与 binding 都需一致参数，重复声明不兼容会关闭 channel；验证应读取 exchange 和 binding 列表，而非只确认 publish 方法返回并假定已路由，再核对消息实际进入的队列。', '发布成功不等于有队列接收'],
      ['四种交换类型', 'direct 对 routing key 做完整相等匹配，topic 按点分词并支持 * 匹配一段、# 匹配零到多段，fanout 忽略 key 广播到所有绑定队列，headers 用消息头键值匹配。选择类型应依据路由表达能力和运维可见性，不能只因配置短；topic 的 # 范围过宽会意外放大订阅。验证要为每种 exchange 建立至少两个 binding，发布后读取实际队列深度。', '匹配规则决定消息副本'],
      ['队列属性与生命周期', 'durable queue 在 broker 重启后保留定义，exclusive queue 仅限声明连接并随连接关闭删除，auto-delete queue 在最后一个消费者断开后删除；这些属性与消息 persistent 不同。同名队列参数不一致会导致 PRECONDITION_FAILED，客户端应把声明放在受控迁移中。验证应重启 broker 检查队列与消息，并断开消费者观察 auto-delete，不能只检查页面是否仍显示名称。', '队列存活与消息持久分开'],
      ['不可路由与 mandatory', 'publish 设置 mandatory=true 时，exchange 找不到 queue 会返回 basic.return，客户端必须注册 return listener 才能看到；不设置时 broker 可能静默丢弃。alternate exchange 可把未路由消息转送到兜底 exchange，便于审计和告警。验证应发布一个无绑定 key，断言收到 return 的 replyCode、exchange 与 routingKey，同时检查兜底队列深度，而不是只看 publish future 完成，并记录客户端的返回处理结果与返回交换机名称。', '无绑定消息需要显式出口'],
      ['路由故障实验', '删除一个 binding 后重发同一消息，先用 rabbitmqadmin list_bindings 确认差异，再从目标 queue get 不到消息；恢复 binding 后重发并读取 properties.routing_key。若业务端把 channel 级异常与路由失败混为一类，就会漏掉基本返回路径。验收应保存误路由、不可路由和恢复后成功三个队列观察结果，并核对消息属性没有被重新编码。', '先证明绑定再判断投递'],
    ],
  },
  {
    name: m3Name('publisher confirm 与持久化'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '能出版并路由 message，知道 durable queue、persistent message 与 publisher confirm 是不同概念。',
    goal: '能说明 channel confirm、delivery tag、quorum queue 与磁盘刷写的关系，并在 broker 中断时处理确认结果不确定的情况。',
    guidedPractice: '在 publisher 上启用 confirm.select，发送 persistent 消息并记录 broker basic.ack 的 deliveryTag，再停止 broker 重复一次发布，比较确认超时、连接关闭与重连后的消息数量。',
    independentPractice: '独立实现批量发布加异步 confirm 跟踪，要求超时消息进入待重发表，并证明重复重发会被消费者幂等键吸收。',
    commonErrors: [
      '只把消息设置 delivery_mode=2，却声明非持久 queue 或使用 transient exchange，重启后消息仍可能消失。',
      '收到 confirm 超时就无限立即重发，忽略 broker 可能已经接收，造成大量重复消息。',
    ],
    sourceRefs: [
      'RabbitMQ Documentation: Publisher confirms. https://www.rabbitmq.com/docs/confirms',
      'RabbitMQ Documentation: Quorum queues. https://www.rabbitmq.com/docs/quorum-queues',
    ],
    steps: [
      ['channel 上的确认序号', 'channel 开启 confirm 后，publisher 每次 publish 获得递增 deliveryTag，broker 在消息负责保存后发送 basic.ack，无法处理时发送 basic.nack。确认归属于 channel，连接重连后状态必须重新建立；同步 publish 返回与 broker confirm 不是同一层事实。验证应关联 application messageId、channel 与 deliveryTag，记录确认时序与断线重连结果，不能只统计 ack 数量，并保存未确认集合在重连前后的变化与确认时间。', '确认以 channel 序号追踪'],
      ['持久化组合', 'durable queue 保存队列定义，persistent 消息要求可恢复存储，quorum queue 通过 Raft 复制到多个节点，经典 mirrored queue 已不适合作为新系统默认。三者组合仍受磁盘告警和写入策略影响；只设置一个属性不能保证重启恢复。验证应重启 broker、停止一个节点并检查 queue 与消息属性，不能只看 Management 页面队列名称仍在。', '定义、消息与副本共同作用'],
      ['确认延迟与批量窗口', '异步 confirm 允许 publisher 连续发送后按 deliveryTag 回报，吞吐高于逐条等待，但未确认消息会占用内存和待处理表。超时时间过短会误判慢磁盘，过长则重发恢复变慢；应记录 outstanding confirms 与 confirm 延迟。验证可向磁盘较慢的测试节点发送批次，观察 ack 排序和未确认数量，而不是把 network timeout 直接当 broker 拒绝并立即重发。', '未确认批次形成在途窗口'],
      ['不确定结果与幂等重发', '连接在 publish 后、confirm 前断开时，publisher 不知道 broker 是否已保存消息，只能依据业务 messageId 重发，并让消费端用唯一键去重。confirm nack 则表示 broker 明确未成功处理，可进入退避重试；两者应走不同状态机。验证应断开网络制造 unknown outcome，最终核对 broker 消息数和业务副作用，不能单靠 deliveryTag 猜测，也不能假定重发一定重复。', '确认丢失不等于消息丢失'],
      ['可靠性验收', '同时启用持久 queue、persistent message、publisher confirm 与消费者手动 ack，依次注入 broker 重启和发布连接断开，保存每一步 publish、confirm、消费与重启后消息数。若 min quorum 不可用，发布应报错或阻塞在受控超时，而不是无限占用生产者。验收必须覆盖不丢、允许重复、重复可吸收和超时未知四个边界，并核对重启后每条业务键只处理一次。', '可靠投递包含重复代价'],
    ],
  },
  {
    name: m3Name('consumer ack、nack 和重投'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能消费队列消息并读懂 deliveryTag，理解 prefetch 限制未确认消息数量。',
    goal: '能区分 ack、reject、nack 与重新入队的语义，解释消费者崩溃后的 redelivered 标记，并避免毒消息无限循环。',
    guidedPractice: '以 manual ack 消费一个队列，分别执行成功 ack、处理失败后 nack requeue=false、处理失败后 nack requeue=true，使用 rabbitmqctl list_queues 对比 ready 与 unacked 数量。',
    independentPractice: '独立实现带有限重试的消费者，根据 x-death 或自定义 headers 判断尝试次数，超过上限转死信而不是继续 requeue。',
    commonErrors: [
      '业务处理抛异常后自动 ack，消息被删除而实际副作用没有完成。',
      '对所有错误都 nack requeue=true，毒消息在消费者之间循环并占满 CPU。',
    ],
    sourceRefs: [
      'RabbitMQ Documentation: Consumer acknowledgements. https://www.rabbitmq.com/docs/confirms#consumer-acknowledgements',
      'RabbitMQ Documentation: Consumers and delivery. https://www.rabbitmq.com/docs/consumers',
    ],
    steps: [
      ['deliveryTag 与确认范围', 'broker 在 channel 内为 delivery 分配 deliveryTag，basic.ack 可确认单条，multiple=true 时确认该 tag 及之前所有未确认消息；确认只对当前 channel 有效。未确认消息计入 unacked，消费者断开后重新入队并带 redelivered 标记。验证应同时查看应用处理记录与 list_queues 的 messages_unacknowledged，并记录确认顺序，不能把收到 message 当确认成功，还要核对确认前后的队列计数与动作时间。', '确认不是消费回调返回'],
      ['reject 与 nack', 'basic.reject 一次处理一条消息，可以 requeue 或丢弃；basic.nack 可配合 multiple 批量拒绝，并选择是否重新入队。重新入队会把消息放到原队列头部附近，没有延迟和次数上限，毒消息可能立即回到同一消费者。验证应记录 redelivered、x-death 与失败次数，并确认有限重试后才进入死信，同时观察队列是否出现热点循环。', '重投策略必须有限'],
      ['处理成功与副作用提交', '数据写入数据库成功后应再 ack；若 ack 前崩溃，消息会重投并可能重复执行，因此持久副作用需使用消息 ID 唯一键。若业务要求先记录失败再 ack，失败记录必须持久且可补偿，不能吞掉异常。验证可让消费者在写库后 ack 前 kill，重启后确认同一条 redelivered 被幂等吸收，并保留两侧时间戳。', 'ack 位置对应副作用边界'],
      ['未确认容量与连接损失', 'channel.prefetch 限制未确认数量，连接或 channel 关闭时所有未确认 delivery 会重新入队，其他消费者可接手。大量 unacked 会占用 broker 内存并掩盖实际处理能力，消费者数量多也不代表吞吐线性增加。验证可暂停处理观察 unacked 上升，再杀进程确认 ready 重新增加且消息未丢，并核对 redelivered 标记和最终完成消费者。', '断连会把未确认送回队列'],
      ['有限重试实现', '处理失败时读取重试头，先 ack 当前投递，再向带 TTL 的重试 exchange 发布延迟副本，或直接 nack requeue=false 交给 DLX；次数到上限后进入隔离队列并告警。所有复制要保持原 messageId，消费者用幂等键避免重复副作用。验收要证明第一次失败可重试、超过上限只进入死信、正常消息继续流动且没有重复发布。', '重试与死信需要独立路径'],
    ],
  },
  {
    name: m3Name('DLX、延迟、死信和幂等'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '已能手动确认与拒绝消息，知道 queue arguments 会在声明时固定。',
    goal: '能设计死信 exchange、TTL 延迟队列与隔离队列，使失败消息有重试上限、可审计并在修复后安全重放。',
    guidedPractice: '声明带 x-dead-letter-exchange 的业务队列，分别制造 reject、消息 TTL 到期和队列超限三种死信条件，用 Management 与 rabbitmqctl 读取 x-death 头和死信队列深度。',
    independentPractice: '独立搭建两级延迟重试与最终死信队列，编写死信检查工具，要求能够修复原因后按原 messageId 重放而不重复副作用。',
    commonErrors: [
      '只在消费端记录失败次数，消息重投后计数器丢失，导致无限重试。',
      '把死信队列当作永久归档，不设置容量、告警和重放入口，最终形成无人处理的黑洞。',
    ],
    sourceRefs: [
      'RabbitMQ Documentation: Dead lettering. https://www.rabbitmq.com/docs/dlx',
      'RabbitMQ Documentation: Time-to-live and expiration. https://www.rabbitmq.com/docs/ttl',
    ],
    steps: [
      ['死信触发条件', '消息被拒绝且 requeue=false、达到消息或队列 TTL、超过队列最大长度或容量时，可被路由到 x-dead-letter-exchange；broker 会更新 x-death 记录原因、队列和次数。死信不是自动修复，只是把失败移到可观察位置。验证可在死信 header 中检查 reason 与 queue，并比较原队列和死信队列的计数，不能只看原队列深度下降，并保存死信头中的原因与计数。', '死信记录失败原因'],
      ['DLX 与 DLK 配置', 'x-dead-letter-exchange 和 x-dead-letter-routing-key 在 queue 声明参数中固定，修改必须重建队列或做迁移；死信 exchange 本身仍需绑定死信 queue，否则消息会再次不可路由。参数变更与同名队列冲突会关闭 channel，部署脚本应显式版本化。验证应读取 queue arguments 和 binding，再制造一次拒绝并确认死信路由成功及原消息属性完整，同时核对死信队列绑定与参数一致。', '死信仍需要完整路由'],
      ['TTL 延迟队列', '消息级 expiration 从到达队列时计算，队列级 x-message-ttl 从入队时生效，队列头部消息未过期会阻塞后续消息被投递，因此不同延迟不适合共用一条 FIFO 延迟队列。常见做法按延迟档位分队列并结合 DLX，但高容量仍需核对队列和时间精度。验证要测头部长 TTL 与后续短 TTL，防止延迟顺序被 FIFO 卡住。', 'FIFO 头部决定延迟效果'],
      ['幂等与重放身份', '每次重试应保留业务 messageId，并增加 attempt、firstSeenAt 与 failureReason 等头；消费端在数据库中以 messageId 建立唯一处理记录，成功后才 ack。死信修复后可重新发布原 payload，但必须允许已部分成功的步骤被检查或补偿。验证要重放同一 messageId 两次，确认只产生一次外部副作用并有审计记录，同时保留失败原因。', '重放身份先于重放动作'],
      ['死信运行闭环', '监控死信队列深度、增长速度、最早消息年龄与失败原因分布，把超过阈值的事件发给负责人，并提供查询、修复、批量重放和暂停入口。重放前先验证消费者版本与数据已修复，重放后进行限速，避免积压瞬间冲击下游。验收应覆盖发现、定位、修复、限速重放和再次失败五步。', '死信必须有负责人和出口'],
    ],
  },
  {
    name: m3Name('流控、预取和消费者容量'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '能读取队列 ready 与 unacked，理解 prefetch 与业务并发、数据库连接池之间的关系。',
    goal: '能根据消息处理时间和 prefetch 计算在途容量，识别 broker 内存或磁盘告警，并设计不会压垮下游的消费者扩缩容方案。',
    guidedPractice: '在 prefetch 为 1、10、100 三组配置下压入固定消息量，记录吞吐、p99、unacked、消费者 CPU 与数据库连接等待，再把结果画成容量曲线。',
    independentPractice: '独立为一个发信队列制定容量计划，给出消费者数量、prefetch、下游并发、重试队列和最大积压阈值，并完成一次十倍流量演练。',
    commonErrors: [
      '只增加消费者数量，不限制 prefetch，导致每个消费者一次拉取大量消息并压垮下游。',
      '把 messages_ready 当成全部积压，忽略 unacked 与 delayed 消息仍然占用容量和处理责任。',
    ],
    sourceRefs: [
      'RabbitMQ Documentation: Consumer prefetch. https://www.rabbitmq.com/docs/consumer-prefetch',
      'RabbitMQ Documentation: Flow control. https://www.rabbitmq.com/docs/flow-control',
    ],
    steps: [
      ['prefetch 是未确认窗口', 'basic.qos 的 prefetch_count 限制单 consumer 或 channel 未确认消息数量，global=false 通常按 consumer 生效；值越大，网络往返越少但内存与下游并发越高。窗口应覆盖处理时间乘以目标并发，而不是直接设为无限。验证可观察 unacked 是否稳定在设定附近，以及数据库活跃连接是否超过上限，并记录 p99 处理耗时与预取值的对照。', '预取量就是在途工作量'],
      ['broker 流控与磁盘告警', 'RabbitMQ 在内存或磁盘低于阈值时会阻塞发布连接，防止自身耗尽资源，Management 显示 alarm 与 connection blocked。publish confirm 可能长时间不返回，应用必须有超时、暂停生产和背压信号，不能继续无限堆积本地队列。验证应在测试节点制造磁盘高水位并观察 blocked 原因与恢复信号，而不是直接操作生产磁盘。', '代理保护会反压生产者'],
      ['消费者容量计算', '若单条平均处理时间 T 秒、每消费者 prefetch P、消费者数 C，则理论上限约为 C×P/T，但受数据库连接、外部 API 和 CPU 限制。先把下游容量测成硬上限，再反推消费者与 prefetch；盲目扩容会制造更多锁竞争。验证要通过阶梯压测找到吞吐平台，并记录首超限资源而不是只看总 QPS 与消费者数量。', '瓶颈可能在代理之外'],
      ['积压构成与处置顺序', 'queue 的 messages_ready、messages_unacknowledged 与 delayed 分别表示待投递、处理中与延迟消息；总积压需要相加并区分增长来源。处置顺序通常是先确认消费者健康与下游容量，再限速重放死信，最后按分区或路由拆队列；直接清空队列会丢失业务消息。验证应保存每类计数随时间变化的曲线，并核对消息来源。', '三类积压需要分开处理'],
      ['十倍流量演练', '保持消息体与失败率不变，把生产速率提升十倍十分钟，观察 ready、unacked、磁盘、publish blocked 与业务 p99。根据曲线决定扩消费者、降 prefetch、拆分队列或拒绝入口流量，并记录恢复所需时间。验收标准应包含无 broker 资源告警、下游不超连接池、积压可回落到阈值以下且死信原因可解释，并记录恢复后的正常流量占比。', '容量方案要能解释拐点'],
    ],
  },
];

const m4Stage = 'Nginx、Gateway 与负载均衡';
const m4Name = (topic: string) => `中间件源码 · ${m4Stage}：${topic}`;

export const HANDWRITTEN_MIDDLEWARE_SOURCE_M4_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: m4Name('event cycle、worker 和连接状态'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已理解 TCP 连接、文件描述符和 Linux 非阻塞 IO，能启动 Nginx 并读取 error.log。',
    goal: '能解释 Nginx master/worker、epoll 事件循环和连接状态，并用 stub_status 与文件描述符指标定位连接耗尽。',
    guidedPractice: '在启用 stub_status 的测试 Nginx 上保持多条长连接并发送慢请求，记录 Active、Reading、Writing、Waiting、worker_connections 与进程文件描述符数量。',
    independentPractice: '独立调低 worker_connections 复现连接耗尽，恢复配置后证明新连接可用，并说明 keepalive 与 upstream 连接池分别消耗在哪一层。',
    commonErrors: [
      '以为 worker_processes 越多越好，忽略每个 worker 的 worker_connections 和系统文件描述符上限。',
      '只看 Active 连接数，不区分 Waiting、Reading、Writing，误判连接池和慢后端造成的问题。',
    ],
    sourceRefs: [
      'Nginx Documentation: Connection processing methods. https://nginx.org/en/docs/events.html',
      'Nginx source: src/event/ngx_event.c. https://github.com/nginx/nginx/blob/master/src/event/ngx_event.c',
    ],
    steps: [
      ['master 与 worker 分工', 'master 读取配置、绑定监听端口并管理 worker，worker 以非 root 用户处理连接和上游请求，平滑 reload 时新旧 worker 短暂并存。每个 worker 独立维护事件循环，连接量不由 master 统一调度；验证应读取 worker 进程、监听 socket 与 nginx -T 的最终配置。若只看 master 进程存在，不能证明后端或配置已正常服务，还要核对 worker 的归属与监听端口。', '管理进程不处理业务连接'],
      ['epoll 事件循环', 'Linux 上 Nginx 使用 epoll 等事件驱动机制，在 ngx_event.c 与平台事件模块中把可读可写事件加入定时器与队列，同一个 worker 可管理大量空闲连接而不为每条连接创建线程。连接空闲会增加 Waiting，不一定消耗 CPU；大量活跃响应才会推高 CPU 与 Writing。验证要同时读取 stub_status 与 worker CPU，不能只按连接数扩容或仅凭 CPU 判断容量。', '事件就绪才处理'],
      ['连接与文件描述符预算', 'worker_connections 限制单 worker 可同时处理的连接，代理场景一条客户端连接通常还占用一条 upstream 连接，因此实际客户端容量小于该值；worker_rlimit_nofile 与 systemd LimitNOFILE 必须覆盖监听、日志、上游和临时文件。验证可在受限测试机观察 accept 失败与打开文件数，不能把 1024 默认值直接套到代理节点，并记录系统级限制。', '每条代理连接占两份配额'],
      ['keepalive 与 upstream 池', '客户端 keepalive_timeout 延长复用窗口，upstream 块内 keepalive 指令缓存到后端的空闲连接，但还需 proxy_http_version 1.1 与 Connection 请求头清空才能按预期复用。池太小会出现频繁握手，池太大占用后端连接；验证可比较 upstream keepalive 数调整前后的连接建立率和后端并发，并确认请求头已被正确清理，同时保存连接复用率与握手次数。', '复用连接要两端协议配合'],
      ['连接耗尽实验', '在隔离环境把 worker_connections 设成较小值，用并发长连接与慢响应占满配额，stub_status 与 error.log 应显示连接不足或上游等待；恢复配置并 reload 后验证新请求成功率。若只增加 worker_processes 而不调整文件描述符，仍可能失败。验收应记录 Active、fd 使用、错误日志、恢复时间和 reload 后的新连接结果，并核对 worker 配置是否真正重载。', '容量边界可观测才可运维'],
    ],
  },
  {
    name: m4Name('upstream、健康检查与负载策略'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '能配置 proxy_pass 到上游服务，理解 Nginx 开源版与商业版功能边界。',
    goal: '能选择轮询、least_conn 与哈希策略，用被动 max_fails、fail_timeout 和 proxy_next_upstream 处理单实例故障。',
    guidedPractice: '启动两个返回实例标识的后端，配置 upstream 并分别使用轮询、least_conn 与 ip_hash，停止其中一个实例后记录客户端响应、Nginx error.log 和恢复时间。',
    independentPractice: '独立为状态服务设计保持会话方案，说明为何 ip_hash 不适用于 NAT 后大量客户端，并比较粘性 Cookie、外部分布式会话与无状态令牌的成本。',
    commonErrors: [
      '把 Nginx 开源版被动失败检测当作立即健康检查，不知道实例要失败并经过 fail_timeout 才会暂时摘除。',
      '使用 ip_hash 解决登录会话后，忽略 NAT 客户端共享 IP 造成的严重倾斜。',
    ],
    sourceRefs: [
      'Nginx Documentation: ngx_http_upstream_module. https://nginx.org/en/docs/http/ngx_http_upstream_module.html',
      'Nginx Documentation: ngx_http_proxy_module. https://nginx.org/en/docs/http/ngx_http_proxy_module.html',
    ],
    steps: [
      ['upstream 与 proxy_pass', 'upstream 块给后端命名并保存 server 列表，location 中的 proxy_pass 把请求转到该组；proxy_set_header Host、X-Forwarded-For 与 X-Forwarded-Proto 要由入口层正确设置，否则后端生成错误链接与日志。DNS 解析时机、尾部斜杠和路径改写会改变实际 URI，验证必须从后端访问日志看 method、host、path 和来源地址，并核对原始 URI 与改写值，同时比较入口日志与响应头并保存响应头。', '代理规则要追到后端请求'],
      ['负载策略选择', '默认轮询按权重分配，least_conn 偏向当前活动连接较少的实例，ip_hash 按客户端地址稳定映射，hash 指令可按自定义 key 做一致性散列。策略只改变选择，不修复后端请求耗时差异；长连接和无状态服务通常优先 least_conn 或随机均衡。验证要按实例统计请求数、活跃连接与 p99，而不只比较总吞吐。', '策略匹配请求与实例特征'],
      ['开源被动失败检测', 'Nginx 开源版 server 的 max_fails 与 fail_timeout 是失败次数和观察窗口，连接失败、超时或特定响应可计入失败；NGINX Plus 才提供主动 health_check。被动检测期间仍可能有请求先失败，需要客户端重试或入口保护。验证应停后端并检查首个失败请求、后续摘除窗口与自动恢复，不能把页面上仍显示 server 当健康。', '失败后摘除而不是提前探测'],
      ['proxy_next_upstream', 'proxy_next_upstream 指定连接错误、超时、部分 5xx 等条件下尝试下一台，proxy_next_upstream_tries 和 timeout 限制重试预算；对非幂等 POST 盲目重试可能重复扣款。错误响应若未被列入条件，会直接返回客户端。验证应分别制造连接拒绝、读超时和业务 500，记录尝试次数与后端副作用，确认重试集合符合业务语义。', '代理重试必须尊重幂等性'],
      ['故障摘除与恢复演练', '停止一台后端后连续请求上游组，观察失败请求被转发到存活实例、max_fails 达到后暂时摘除，以及 fail_timeout 后试探恢复。若两台都失败，应返回明确 502 或 504 并触发入口告警。验收需要后端实例标识、Nginx error.log、请求状态码、恢复时间和重试次数五组证据，并记录摘除前后每台实例成功率。', '摘除和恢复都要验证'],
    ],
  },
  {
    name: m4Name('proxy buffering、超时和流式响应'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已完成 upstream 路由课时，能区分连接建立超时、读超时与客户端写超时。',
    goal: '能解释 proxy_buffering、缓冲区与临时文件，分别配置普通 JSON、慢后端和 SSE，并证明各层超时的触发条件。',
    guidedPractice: '用同一后端提供普通响应、慢响应和持续事件流，切换 proxy_buffering on/off，记录客户端首字节时间、Nginx 临时文件与 proxy_read_timeout 错误日志。',
    independentPractice: '独立为订单查询与通知流配置两个 location，给出缓冲、超时、上传大小和连接头设置，并用 curl 与日志证明订单不被截断、事件流持续输出。',
    commonErrors: [
      '把 proxy_read_timeout 当成后端总处理时间，实际上它按两次读操作之间无数据计时。',
      '启用 buffering 同时希望 SSE 实时到达，未关闭缓冲或使用 X-Accel-Buffering。',
    ],
    sourceRefs: [
      'Nginx Documentation: proxy buffering and timeouts. https://nginx.org/en/docs/http/ngx_http_proxy_module.html',
      'Nginx Documentation: WebSocket proxying. https://nginx.org/en/docs/http/websocket.html',
    ],
    steps: [
      ['proxy_buffering 机制', '开启 proxy_buffering 后 Nginx 尽快从后端读取响应到内存缓冲区，客户端按自身速度消费，缓冲区超出 proxy_buffers 可写临时文件，proxy_max_temp_file_size 可以关闭或限制这一能力。它解耦慢客户端和快后端，但会让首字节与后端真实推送时机分离；验证要观察日志中的 upstream 完成时间、临时文件增长与客户端首包时间。', '缓冲解耦两端速度'],
      ['超时类型边界', 'proxy_connect_timeout 限制与后端建立连接，proxy_send_timeout 限制向上游发送两次写之间的间隔，proxy_read_timeout 限制从上游读取两次数据之间的间隔，不是整个请求固定上限。后端持续发送小片段可让读超时反复重置，而完全没有数据才会触发。验证可分别模拟连接拒绝、发送停滞和读停滞，并在 error.log 中确认对应阶段。', '超时针对阶段间隔'],
      ['流式响应配置', 'SSE 或长轮询需要 proxy_buffering off 或后端返回 X-Accel-Buffering: no，同时使用 HTTP/1.1、空 Connection 与足够长的 proxy_read_timeout，避免 Nginx 聚合事件。压缩可能继续延迟小片段，应结合 gzip 条件评估。验证用 curl -N 记录事件到达间隔，并在客户端断开后确认上游连接释放，同时检查响应头与 chunk 边界，保存首包、尾包和断开时间，并记录每次推送与响应字节。', '流式路径要关闭聚合'],
      ['请求体与上传边界', 'client_max_body_size 在请求体读取阶段限制大小，client_body_buffer_size 控制内存缓冲并可能写入临时文件，proxy_request_buffering off 可边收边发但会把慢客户端压力传给后端。上传接口应结合限速、临时目录和磁盘余量监控；验证应发送边界大小、超限体和慢上传，观察 413、临时文件与后端连接占用及清理结果，并核对超限上传的临时文件已清理。', '入站缓冲也有资源代价'],
      ['超时与流式对照实验', '先让后端每两秒推送一次持续二十秒，确认 SSE location 客户端持续收到；再把普通 JSON location 的 proxy_read_timeout 调到低于后端无响应间隔，复现 504 并从日志定位。两个路径调试完成后，验收应保存首字节时间、事件间隔、状态码和后端取消行为，并确认超时路径没有继续占用上游连接，还要记录每次超时对应的实例。', '接口类型决定代理配置'],
    ],
  },
  {
    name: m4Name('Gateway 路由、过滤器和全局异常'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '已完成 Nginx 入口课时，了解 HTTP 路由、过滤器链与 WebFlux 非阻塞模型。',
    goal: '能配置 Spring Cloud Gateway 的 predicate 与 filter 顺序，处理全局异常和下游超时，并识别阻塞调用对事件循环的破坏。',
    guidedPractice: '用 YAML 声明路径与主机 predicate、StripPrefix 与限流过滤器，再加入一个记录耗时的 GlobalFilter，通过 actuator/gateway/routes 和下游日志核对最终路径与执行顺序。',
    independentPractice: '独立实现超时、重试与统一错误响应，要求只对幂等 GET 重试，并用测试证明 404、下游 503 与超时不会被包装成错误状态码。',
    commonErrors: [
      '普通 Filter 链里调用阻塞 JDBC 或同步 HTTP，耗尽 WebFlux 事件循环线程。',
      '只按 filter 名称猜测顺序，不知道 Ordered 值与多个 filter 的组合会改变请求和响应阶段。',
    ],
    sourceRefs: [
      'Spring Cloud Gateway Reference. https://docs.spring.io/spring-cloud-gateway/reference/',
      'Spring Framework WebFlux Reference. https://docs.spring.io/spring-framework/reference/web/webflux.html',
    ],
    steps: [
      ['Route 与 Predicate', '每条 Gateway route 由 id、目标 uri、predicate 集合与 filter 集合组成，路径、Host、Header、Method 等 predicate 都匹配才会进入该 route；顺序靠前的 route 先判断。uri 可以指向服务发现服务名或固定地址，lb 前缀使用负载均衡客户端。验证可从 actuator/gateway/routes 读取最终配置，并用不同 Host 与 path 请求确认只命中一个后端，同时记录命中的 route id，并保存最终路由表与命中次数。', '先匹配路由再执行过滤'],
      ['Filter 顺序与请求改写', 'Gateway 把 RoutePredicateHandlerMapping、GatewayFilter 与 GlobalFilter 组成责任链，pre 阶段按顺序执行，post 阶段逆序返回；StripPrefix、RewritePath 与 AddRequestHeader 会改变下游看到的请求。Ordered 值相同时合并规则仍可能受注册顺序影响，必须通过下游访问日志验证 URI 与 headers。若只在入口打日志，无法看出改写后的真实请求与响应头变化，应逐层记录请求头与路径结果。', '入口与下游请求要分开核对'],
      ['异常响应边界', '下游连接失败、响应超时与业务 4xx 具有不同语义，GlobalFilter 和 ErrorWebExceptionHandler 应保留可识别状态码并返回统一错误体，不能把所有异常改成 200。重试过滤器只应覆盖幂等请求，且总时长与次数受全局 deadline 限制。验证分别制造 404、503、读超时和非法参数，检查状态码、错误码与 traceId 一致，并确认重试没有掩盖原始原因。', '异常映射不能吞掉状态'],
      ['WebFlux 阻塞边界', 'Gateway 运行在 WebFlux 响应式线程模型，自定义 filter 中的阻塞 JDBC、Thread.sleep 或同步 HTTP 会占住事件循环线程，使其他请求排队。需要阻塞资源时应隔离到 boundedElastic 并限制并发，不能简单 subscribe 后继续执行。验证可在 filter 中模拟阻塞并压测，观察事件循环线程数、队列长度与延迟之间的相关性，并保存线程状态与错误日志。', '阻塞调用会放大入口延迟'],
      ['路由热更新与故障验收', '配置中心更新 route 后，用 actuator 查询确认旧 route 与新的 predicate 已切换，再发起两套路径请求；若目标实例下线，LoadBalancer 与重试应返回受控错误并记录上游耗时。验收要保存路由快照、下游日志、错误码、恢复时间与请求命中 route id，避免只凭管理端点 JSON 判定生效，并核对旧路由已不可再次命中。', '配置生效要落到真实请求'],
    ],
  },
  {
    name: m4Name('L4/L7、会话保持和故障域'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '能区分 TCP 与 HTTP 请求，理解 Nginx upstream 和 Gateway 的基本路由。',
    goal: '能根据协议能力、粘性会话、健康检查和故障域选择 L4 或 L7 入口，并设计跨机房失效时的流量降级。',
    guidedPractice: '搭建一个 TCP 负载入口和一个 HTTP Gateway 入口，分别观察客户端 IP、Host、请求路径与连接复用，再停止一个可用区实例记录健康摘除和跨区流量。',
    independentPractice: '独立为 WebSocket 通知与普通 API 写入口层方案，说明 L4 透传、L7 路由、会话保持、跨区配额和回滚条件。',
    commonErrors: [
      '在 L4 层按 Host 或路径路由，忽略 TCP 负载器看不到加密后的 HTTP 内容。',
      '把会话粘性当作高可用，实例故障后内存会话仍丢失，用户被迫重新登录。',
    ],
    sourceRefs: [
      'Nginx Documentation: Load balancing. https://docs.nginx.com/nginx/admin-guide/load-balancer/http-load-balancer/',
      'Spring Cloud Gateway Reference: LoadBalancer. https://docs.spring.io/spring-cloud-gateway/reference/',
    ],
    steps: [
      ['L4 与 L7 能力边界', 'L4 负载器按 TCP/UDP 连接和源地址等传输信息转发，看不到 HTTP Host、路径与 Cookie，适合 TLS 透传和高吞吐连接；L7 代理终止或理解 HTTP，可做路径路由、头部改写、重试和观测，但需要处理证书、请求缓冲与协议解析。验证应分别从后端读取 SNI、Host、路径和客户端地址，确认入口实际暴露的信息。', '代理层级决定可见信息'],
      ['连接级负载与请求级负载', 'L4 通常按新连接分配，长连接会让负载长期落在少数后端；L7 可逐请求选择 upstream，但 keepalive 连接池仍影响分布。least_conn、加权与哈希参数要结合请求耗时和连接复用判断，不能只看初始连接数。验证可在持续请求下统计每个后端的请求频率和活跃连接，观察长流与短 API 的差异。', '复用会改变分配粒度'],
      ['会话保持方案', 'ip_hash 以客户端地址稳定映射，NAT 后大量用户共享地址会倾斜；Cookie 粘性把实例写入 Cookie，扩容会改变映射；无状态令牌或外部共享会话不依赖入口粘性。粘性只保路由，不保证实例故障后会话仍存在。验证应模拟客户端固定来源、实例下线与重新登录，比较会话丢失和分布均匀度。', '粘性不能替代共享状态'],
      ['健康检查与故障域', '入口健康检查应区分进程存活、依赖就绪和可接流量，跨可用区 upstream 要设置权重与最大故障域容量，避免一个区故障后剩余区被瞬间压垮。Nginx 开源被动检测需要请求先失败，Gateway 可结合服务发现状态；指标应记录实例、可用区和失败原因。验证需要停止单实例、再停止整个区，确认流量下降与恢复边界。', '可用区容量要预留余量'],
      ['双入口故障演练', '为同一服务保留 L4 与 L7 入口，停止一个 Nginx 实例和一组 Gateway 实例，记录 DNS 或 VIP 切换、TLS 握手、路由命中、上游重试和用户可见错误。验收要求单实例故障不造成全局失败、跨区容量不超过预算，并且回滚路径可在运行手册中逐步执行。只证明页面能打开不足以覆盖入口层。', '故障域决定入口冗余'],
    ],
  },
];

const m5Stage = 'Apollo、HikariCP 与配置发布';
const m5Name = (topic: string) => `中间件源码 · ${m5Stage}：${topic}`;

export const HANDWRITTEN_MIDDLEWARE_SOURCE_M5_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: m5Name('Apollo Portal、Config Service 和客户端缓存'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '能启动 Apollo 本地环境，理解应用配置与配置中心不是同一个运行进程。',
    goal: '能画出 Portal、Admin Service、Config Service 与客户端缓存的配置发布链路，并在 Config Service 短暂不可用时验证本地缓存兜底。',
    guidedPractice: '在 Apollo 测试环境创建应用与默认 namespace，发布一个键值，再在客户端打印配置来源和刷新时间，停止 Config Service 后重启客户端观察缓存读取。',
    independentPractice: '独立记录一次配置从 Portal 文本编辑到 release、客户端长轮询通知、内存生效和本地缓存落盘的完整时间线。',
    commonErrors: [
      '把 Portal 当客户端运行时依赖，Portal 不可用就认为应用不能启动或读取配置。',
      '只改草稿文本而没有创建 release，重启客户端后仍读到旧版本。',
    ],
    sourceRefs: [
      'Apollo Configuration Center Documentation. https://www.apolloconfig.com/',
      'Apollo Design. https://www.apolloconfig.com/#/zh/design/apollo-design',
    ],
    steps: [
      ['组件职责', 'Portal 提供人员操作和权限界面，Admin Service 处理应用、namespace 与 release 管理，Config Service 面向客户端提供配置读取，客户端通过 Meta Server 或配置地址发现服务。Portal 停机不应阻断运行时读取；验证应分别关闭 Portal 与 Config Service，记录客户端启动、刷新和错误行为。若把所有组件当单一 API，就无法解释控制面故障与数据面故障的差别。', '控制面与读取面分开'],
      ['namespace 与键模型', 'Apollo 以 appId、cluster、namespace 定位配置，public namespace 可被多个应用关联，私有 namespace 只属于当前应用；键是字符串，类型校验与默认值通常在客户端绑定层完成。namespace 权限和发布范围决定影响面，不能把生产数据库密码放进公共 namespace。验证应查询目标 namespace 的实际 release 和键值，避免只按本地 properties 文件判断配置来源，并保留查询时间与操作人。', '定位三要素不可混用'],
      ['客户端长轮询与缓存', '客户端启动时优先从本地缓存恢复，随后向 Config Service 请求配置并维护通知 ID，服务端没有变化时挂起通知请求，有变更时返回通知，客户端再拉取完整配置。Config Service 短暂不可达时，已缓存配置可让应用继续启动，但缓存可能是旧版本。验证要保存缓存文件路径、最后刷新时间和远程失败日志，明确降级边界。', '本地缓存保证可启动'],
      ['发布链路与客户端生效', 'Portal 修改草稿后需创建 release，release 写入数据库并由 Admin Service 通知相关 Config Service，客户端收到通知后更新内存并触发变更监听。不是每次 getProperty 都访问远端，运行中读取通常走本地内存。验证应记录 release 版本、通知 ID 与监听器触发时间，若只打印最终值，无法区分是否在目标时刻、目标客户端生效。', '发布是版本化控制动作'],
      ['Config Service 故障演练', '停止一个 Config Service 实例后继续请求新客户端，已有缓存客户端应能启动并按退避重试；删除本地缓存再启动则可能无法获得配置。恢复服务后观察客户端重新同步的版本与时间。验收必须同时覆盖有缓存和无缓存两条路径，不能只验证服务恢复后页面可用。', '降级能力取决于缓存'],
    ],
  },
  {
    name: m5Name('命名空间、灰度、版本和回滚'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '已能创建 Apollo namespace 和 release，理解应用与 cluster 的定位关系。',
    goal: '能用 namespace 隔离配置影响面，通过灰度规则限制发布范围，并依据 release 历史完成可审计回滚。',
    guidedPractice: '在测试应用创建公共与私有 namespace，发布一个灰度 release 仅命中指定客户端 IP，再回滚到上一版本，记录 release 编号、灰度规则、客户端生效和审计日志。',
    independentPractice: '独立设计一次连接池参数变更，要求先小范围灰度、观察指标、再全量，失败时回滚到明确 release 并验证旧配置恢复。',
    commonErrors: [
      '先修改公共 namespace 影响所有应用，再尝试在客户端代码中按应用忽略错误值。',
      '执行回滚只改文本草稿，没有发布新 release，客户端版本与审计记录仍停留在错误配置。',
    ],
    sourceRefs: [
      'Apollo Release Management. https://www.apolloconfig.com/#/zh/usage/apollo-user-guide?id=%E5%8F%91%E5%B8%83%E9%85%8D%E7%BD%AE',
      'Apollo Gray Release. https://www.apolloconfig.com/#/zh/usage/apollo-user-guide',
    ],
    steps: [
      ['namespace 影响面', '公共 namespace 通过关联让多个应用共享键，私有 namespace 只对当前应用可写，cluster 则用于同应用不同部署环境的差异。配置按应用、cluster、namespace 三层定位，任何一层写错都可能让目标实例读取另一份值。验证应从客户端日志打印 appId、cluster、namespace 与实际 release，不能只打开 Portal 的当前页查看目标值，并保存客户端上报的定位标签。', '共享范围决定风险范围'],
      ['发布版本与审计', '每次 release 保存完整键值快照、发布人和发布时间，草稿修改不会自动进入客户端；审计还记录灰度规则变化。回滚应基于旧 release 创建新的发布动作，保留完整历史而不是删除记录。验证应比对 release key、JSON 内容、操作人和客户端拉取版本，确保错误值与正确值都有可追溯来源。', '版本快照支持可审计恢复'],
      ['灰度规则生效', '灰度 release 只对匹配的客户端 IP 或 label 可见，其他实例继续读取全量旧版本；规则依赖客户端上报信息，代理、NAT 或错误 label 可能让命中范围偏离预期。验证应在至少两个客户端打印实例 IP、label、配置值和 release，确认命中与未命中两组证据。若只从一个实例读取，无法证明灰度边界。', '灰度必须对照命中组'],
      ['回滚执行边界', '发布错误的最大连接数后，客户端可能已创建新连接池，单纯回滚配置不会自动关闭旧连接；回滚发布后还需触发安全重启、连接重建或应用级收敛逻辑。验证应记录错误 release、回滚 release、连接池指标恢复和业务请求结果。配置文件值恢复不等于运行时资源状态恢复，这一步是企业演练的关键。', '配置回滚不等于资源回滚'],
      ['配置变更联合验收', '为一次连接池上限调整建立变更单，包含目标 namespace、灰度实例、观察指标、失败阈值和回滚 release。按灰度发布后观察十分钟，再全量发布并核对所有实例 release；注入超时后执行回滚并验证旧值。验收要包含版本、实例、指标、审计与回滚耗时五条证据链，并核对发布后每个实例实际值。', '变更动作留下证据链'],
    ],
  },
  {
    name: m5Name('HikariCP 获取、归还和等待队列'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '能用 JDBC 执行查询，理解连接不是线程且数据库连接有独立会话状态。',
    goal: '能解释 HikariCP 的池化连接、ConcurrentBag 获取、close 归还与等待超时，并读懂 active、idle、waiting 指标。',
    guidedPractice: '把 maximumPoolSize 设为 2，启动十个并发查询并记录 HikariPool 指标、getConnection 等待和 connectionTimeout，再逐步归还连接观察 waiting 下降。',
    independentPractice: '独立构造连接获取超时与服务响应变慢两种负载，区分池耗尽与查询本身慢，并给出连接池大小和数据库连接预算。',
    commonErrors: [
      '把 maximumPoolSize 当作线程数，盲目调到几百，最终超过数据库 max_connections 并拖慢整库。',
      '调用 getConnection 后异常路径没有关闭，活跃连接长期不归还，线程池随后全部等待。',
    ],
    sourceRefs: [
      'HikariCP Documentation. https://github.com/brettwooldridge/HikariCP',
      'HikariCP source: ConcurrentBag.java. https://github.com/brettwooldridge/HikariCP/blob/dev/src/main/java/com/zaxxer/hikari/util/ConcurrentBag.java',
    ],
    steps: [
      ['池化连接的资源模型', 'HikariCP 在启动或最小空闲时创建物理 JDBC Connection，并把包装后的连接对象借给应用线程，close 表示归还而不是关闭物理连接。连接内含会话、事务和游标状态，异常路径必须回滚并 close；否则拿到同一物理连接的下一次请求会继承脏状态。验证应同时记录业务连接数、数据库会话数和池指标，而不是只看请求 QPS。', '借出与归还是核心协议'],
      ['ConcurrentBag 获取路径', 'ConcurrentBag 优先让请求线程从线程本地或共享空闲集合取得连接，空闲没有时再进入等待队列；新增连接与超时由 HouseKeeper 和池管理逻辑处理。maximumPoolSize 限制借出与创建总量，minimumIdle 只影响空闲目标。验证可让两个长查询占满池，第三个请求进入 waiting，确认它没有创建第三条物理连接。', '池大小是硬上限'],
      ['connectionTimeout 的边界', 'application 调用 getConnection 时没有空闲连接，会等待最多 connectionTimeout，超时抛 SQLTransientConnectionException 并增加 connectionTimeout 指标；它不等同于数据库 socketTimeout 或查询 statement timeout。池等待超时说明连接供应不足，查询超时说明已拿连接但执行太久。验证要在日志中区分这两类异常、对应指标和获取连接耗时，并保存等待线程数量与队列长度。', '等池与等 SQL 不是一回事'],
      ['归还与事务清理', 'try-with-resources 保证 close，而 transaction 需要显式 commit 或 rollback；未结束事务的连接归还后可能仍占用数据库锁，Hikari 通常会回滚自动提交状态但应用不应依赖兜底。连接泄漏检测会在超过阈值时打印持有栈，只负责提示不负责强制回收。验证应在异常分支检查 active 归零、数据库 idle in transaction 消失和连接池时间指标恢复。', 'close 前先结束事务'],
      ['容量压测', '固定数据库 CPU、慢查询和事务耗时，逐步提高并发并记录 Hikari active、idle、waiting、connectionAcquireMillis 与数据库会话数。吞吐平台往往由数据库并行能力和 SQL 耗时决定，池扩大只是把压力前置；验收应为每实例、每环境写明 maximumPoolSize、数据库总连接上限与首发瓶颈，并记录压测机配置、连接峰值曲线和实际吞吐拐点。', '连接池容量服从数据库容量'],
    ],
  },
  {
    name: m5Name('连接泄漏、超时和池容量'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '已完成 HikariCP 获取与归还课时，能观察 active、idle、waiting 指标。',
    goal: '能区分连接泄漏、连接失效、查询超时与池容量不足，并用 leakDetectionThreshold、maxLifetime 和数据库会话状态定位问题。',
    guidedPractice: '故意在异常分支遗漏 close，开启 leakDetectionThreshold 后触发请求，抓取连接持有栈并观察 active 长时间不下降；修复后用同一负载确认 active 回到零。',
    independentPractice: '独立对分钟级连接等待做一次故障排查，提交池配置、数据库会话、应用堆栈与修复前后时序图。',
    commonErrors: [
      '看到连接超时就直接扩大 maximumPoolSize，忽略未关闭连接和长事务已经把池占满。',
      'maxLifetime 设置大于数据库或负载均衡的空闲断连时间，复用已被服务端关闭的连接。',
    ],
    sourceRefs: [
      'HikariCP Configuration. https://github.com/brettwooldridge/HikariCP#configuration-knobs-baby',
      'HikariCP Leak detection. https://github.com/brettwooldridge/HikariCP#leak-detection',
    ],
    steps: [
      ['泄漏的可见信号', '连接借出后没有 close，active 会持续上升，idle 耗尽后新请求进入 waiting，最终 connectionTimeout；数据库侧可能出现大量 Sleep 或 idle in transaction 会话。leakDetectionThreshold 不是自动收回，只在借出超过阈值时打印栈。验证要对比应用 active 曲线与数据库会话，确认泄漏对象、调用点和事务状态，而不是先重启掩盖，并保存异常路径调用堆栈。', '先找未归还连接'],
      ['数据库断连与 maxLifetime', '数据库、云代理或防火墙可能主动关闭空闲连接，池内仍保留看似可用的对象。maxLifetime 应短于基础设施强制断连，validationTimeout 与 keepaliveTime 可探测失效；过短又会频繁创建连接。验证应在测试环境等待服务端空闲断连，再执行请求确认池能淘汰旧连接并重建，避免把 SQL 异常误判为查询错误。', '连接寿命服从下层的限制'],
      ['事务与查询超时', '数据库锁等待会让连接处于执行状态，应用 statement timeout 或 JDBC queryTimeout 应限制单条 SQL；事务级超时负责整体边界。若只有 connectionTimeout，线程拿到连接后仍可能无限等待锁，池会被慢慢耗尽。验证要分别制造锁等待和慢查询，记录 SQLState、池等待时间与 transaction duration，确认超时层没有配错或互相覆盖，并确认回滚后连接可再次使用。', '每层超时需要独立覆盖'],
      ['池容量与数据库上限', '总并发连接近似为每实例 maximumPoolSize 乘实例数，必须低于数据库 max_connections 并预留运维连接；扩容应用实例时如果不同步下调池大小，故障转移会瞬间超限。Hikari metrics 应接入 Prometheus，按实例计算 active/idle/waiting。验证可做一次实例数翻倍演练，确认数据库连接总数仍在预算内且故障转移仍有余量，并保留连接总量对照。', '实例扩容会倍增连接'],
      ['泄漏修复闭环', '用 try-with-resources 覆盖所有 JDBC 路径，在异常处记录 operationId，再重放原失败请求；active 应在请求结束后回落，泄漏检测不再出现长持有栈。随后调小 connectionTimeout 验证保护能在预算内触发，而不是让线程无限等待。验收需保存修复前后指标、数据库会话、堆栈与失败请求结果，并核对重复请求只产生一次副作用。', '修复要验证资源回落'],
    ],
  },
  {
    name: m5Name('配置错误与数据库耗尽的联合演练'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '已完成 Apollo 发布与 HikariCP 容量课时，能在测试环境查看 release、池指标和数据库会话。',
    goal: '能处理一次错误连接池配置与数据库容量耗尽叠加的故障，按灰度证据定位、回滚和安全恢复，而不是只在单组件内排障。',
    guidedPractice: '在灰度实例将 maximumPoolSize 从 10 调到 100，同时注入慢 SQL，观察 Apollo release、Hikari waiting、数据库 max_connections 警报与应用 5xx，随后回滚并重启受影响的连接池。',
    independentPractice: '独立编写联合故障演练脚本与运行手册，要求包含发现、熔断入口、灰度回滚、连接重建、积压恢复和数据一致性核对。',
    commonErrors: [
      '先把数据库 max_connections 调大以缓解报错，导致内存、锁竞争与慢查询进一步恶化。',
      '只回滚 Apollo 值而不重建连接池或重启实例，旧的高并发连接仍然留在数据库中。',
    ],
    sourceRefs: [
      'Apollo Configuration Center Documentation. https://www.apolloconfig.com/',
      'HikariCP Documentation. https://github.com/brettwooldridge/HikariCP',
    ],
    steps: [
      ['联合故障的证据面', '错误配置可能让每个实例创建更多连接，慢 SQL 又延长连接占用，最终形成池等待、数据库会话上限和入口超时三重告警。排障顺序应同时读取 Apollo release、Hikari active/waiting、数据库连接与会话、API p99 和 5xx，不能只看某一层阈值。先确定哪个指标最早变化，再判断根因与放大链路以及受影响实例。', '多组件故障要有时间线'],
      ['控制影响面', '发现灰度实例连接数异常后，入口应限制到故障版本流量或停止继续发布，应用侧开启短超时并暂停非核心写入，数据库侧保留管理连接。直接全量回滚可能瞬间触发大量重连，应先摘流再分批重启。验证要记录每一步的实例数、连接数和成功率，证明影响面在收敛。', '先止血再恢复容量'],
      ['灰度回滚与连接重建', '通过 Apollo 创建新的回滚 release 恢复旧池参数，再按批次重启实例或触发连接池重建；连接池不会因为配置文本变化自动把所有旧连接清空。每批恢复后看 active、idle、waiting 与数据库会话，确认新连接数符合预算。验收要同时保存 release 编号、实例重启时间与每批连接回收结果，并确认每批实例均完成回收。', '配置值与运行时资源都要恢复'],
      ['数据库恢复边界', '数据库连接下降后，锁等待和慢 SQL 可能仍在队列中，先杀掉已确认的阻塞会话或等待事务自行结束，再恢复业务流量。不要无审计批量 kill 所有连接，也不要通过重启数据库掩盖慢 SQL。验证应观察锁等待数、事务时长、连接数和业务错误率同步下降，并保留会话操作审计。', '连接恢复不等于事务恢复'],
      ['恢复与复盘', '逐步放开入口和写入，重放故障期间进入重试队列的业务请求，核对唯一键和审计，确保没有重复扣款或漏单。运行手册记录触发指标、决策人、回滚 release、批处理命令、恢复指标与遗留风险。验收要有业务数据对账结果和责任人确认，不能以服务重新上线结束。', '业务对账才算恢复完成'],
    ],
  },
];

const m6Stage = '容量、故障、恢复与中间件运行手册';
const m6Name = (topic: string) => `中间件源码 · ${m6Stage}：${topic}`;

export const HANDWRITTEN_MIDDLEWARE_SOURCE_M6_COURSES: readonly ProgrammingCourseSeed[] = [
  {
    name: m6Name('消息积压、磁盘、ISR 和 rebalance'),
    track,
    contentStatus: 'reviewed',
    minutes: 36,
    prerequisite: '已掌握 Kafka 消费组 lag、ISR 与分区日志，能采集 broker 和 consumer 指标。',
    goal: '能区分消费积压、磁盘增长、副本落后与频繁 rebalance，并建立按分区、按 broker 的容量判断和恢复顺序。',
    guidedPractice: '在测试集群持续生产并暂停部分消费者，记录各分区 lag、磁盘剩余、under-replicated-partitions 与 rebalance 次数，再分批恢复消费者观察追平速度。',
    independentPractice: '独立写出 Kafka 积压运行手册，包含告警阈值、先扩消费者或先降生产的判断、磁盘清理禁区、rebalance 止血和恢复验收。',
    commonErrors: [
      '只看总 lag 不看分区分布，增加消费者后仍被几个热点分区卡住。',
      '磁盘告警时直接删除 broker 日志目录，破坏 segment 与副本恢复状态。',
    ],
    sourceRefs: [
      'Apache Kafka Documentation: Monitoring. https://kafka.apache.org/documentation/#monitoring',
      'Apache Kafka Documentation: Basic Operations. https://kafka.apache.org/documentation/#basic_ops',
    ],
    steps: [
      ['lag 与分区热点', 'consumer lag 等于分区 log-end-offset 减 committed offset，总 lag 可能掩盖单分区积压；同 key 过多或消费者分配不均会让部分分区持续落后。kafka-consumer-groups.sh --describe 应按 partition 查看当前位移与 lag，并结合生产速率和消费速率估算追平时间。若只增加消费者而分区数不足，多余的消费者没有分配，也无法改善热点分区，并核对分配是否覆盖全部分区。', '总积压不能代替分区视图'],
      ['磁盘与保留边界', '日志保留受 retention.bytes、retention.ms 和分区副本数量共同影响，单 broker 磁盘峰值必须在副本全部存活的假设下计算。磁盘告警时应评估保留策略、扩容或迁移副本，不能手工删除 active segment；kafka-log-dirs.sh --describe 可查看各副本大小。验证要记录磁盘增长速率、预计耗尽时间、清理后的 offset 连续性与副本状态，并保存预计耗尽时间的变化。', '容量按副本总量计算'],
      ['ISR 与写入可用性', 'under-replicated-partitions 表示副本未追平，isr-shrink-rate 持续升高会降低写入冗余；min.insync.replicas 不足时 acks=all 生产者应收到错误。恢复副本需要网络与磁盘带宽，若同时触发大量 rebalance 会让追赶更慢。验证应持续观察 ISR 数量、replica lag 与生产错误码，而不是只看 broker 进程存活或短暂恢复，并记录追平所需带宽、恢复耗时与恢复时间线。', '复制余量是写可用性预算'],
      ['rebalance 常见触发源', 'consumer 超时、max.poll.interval.ms 失约、部署滚动、session 超时和订阅变化都会触发 rebalance；每次再平衡都暂停部分分区并增加位移提交失败概率。cooperative 策略降低撤销范围，仍不能保护阻塞处理循环。验证应关联 rebalance 指标、成员日志、处理耗时和发布事件，确定是代码阻塞、网络抖动还是运维动作，并保存触发前最后一次 poll 时间。', '先找触发源再调参数'],
      ['积压恢复演练', '保持消费者不变，把生产速率提高三倍十分钟后停止提升，记录 lag 峰值与预计追平时间；再扩容消费者但不超过分区数，比较追平曲线。恢复必须分批，防止瞬间回源压垮下游，验收要求 lag 回落到阈值、ISR 完整、磁盘停止增长且无重复业务副作用，并记录追平阶段业务错误率。', '恢复速度受下游和分区限制'],
    ],
  },
  {
    name: m6Name('缓存命中率、延迟、内存和复制'),
    track,
    contentStatus: 'reviewed',
    minutes: 39,
    prerequisite: '已掌握 Redis 过期、淘汰、持久化和复制，能读取 INFO 与 slowlog。',
    goal: '能组合命中率、命令延迟、内存与复制指标判断 Redis 故障来源，并避免把低命中率简单归因于缓存容量。',
    guidedPractice: '在测试实例注入冷键、热键过期和大命令，采集 keyspace_hits、keyspace_misses、latency、slowlog、used_memory、evicted_keys 与 replication offset，并画出指标变化时间线。',
    independentPractice: '独立为在线缓存编写告警规则，要求区分命中率下降、主线程阻塞、内存压力和副本延迟，并给出各自的第一处置动作。',
    commonErrors: [
      '只按命中率扩容内存，忽略热键过期、错误 key 设计和请求分布已经改变。',
      '把客户端超时全部归因 Redis 慢，未查看连接池、网络和 replicas 状态。',
    ],
    sourceRefs: [
      'Redis Documentation: INFO command. https://redis.io/docs/latest/commands/info/',
      'Redis Documentation: Latency troubleshooting. https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/',
    ],
    steps: [
      ['命中率与请求结构', 'INFO stats 的 keyspace_hits 和 keyspace_misses 反映 get 类查找结果，命中率下降可能来自新流量、key 拼写、TTL 缩短、淘汰或预热不足。应把命中率按业务 key 前缀拆开，并与数据库回源 QPS 对齐；全局命中率高仍可能掩盖某个核心缓存全 miss。验证要比较变更前后命中、回源、延迟和业务错误四条曲线，并保存关键前缀的请求结构。', '命中率必须结合业务分组'],
      ['延迟与慢命令', 'Redis 延迟由网络排队、连接数、输出缓冲、慢命令和持久化/fork 等因素叠加，slowlog 只覆盖执行耗时，latency monitor 还能采集事件循环抖动。先用 redis-cli --latency 与应用 p99 对照，再查 slowlog、CLIENT LIST 与 INFO persistence。若客户端池等待长而 Redis 延迟正常，根因在应用线程与连接获取，不在命令引擎，并对照网络往返、应用阻塞时间与线程等待证据。', '端到端延迟分段定位'],
      ['内存与淘汰', 'used_memory、used_memory_rss、maxmemory、mem_fragmentation_ratio 与 evicted_keys 要一起看；used_memory 接近上限时写请求可能淘汰热键或返回 OOM，RSS 高则可能来自碎片和客户端缓冲。容量报告应给出峰值、增长率、key 数量和大 key TOP 列表。验证要在测试实例触发淘汰，确认业务命中率、回源顺序与报警阈值受到影响，并记录核心键的回源结果与淘汰键分布。', '内存阈值要关联淘汰行为'],
      ['复制延迟与故障切换', 'INFO replication 提供 master_repl_offset、各 replica offset 和 link 状态，从库延迟会扩大故障切换的丢失窗口；WAIT 只验证指定数量的副本已接收当前写入，不持续保证。演练要记录主库写入、副本 offset、故障时间与提升后的数据。若只检查 replica 在线，无法证明热数据已经追平或切换后没有缺失，并保存位置差与业务对账。', '在线不等于已同步'],
      ['缓存故障演练', '依次注入热键丢失、大 key 扫描、内存达上限和副本断开，分别观察命中率、slowlog、淘汰数、offset 与应用回源 QPS。每类故障给出一个不扩大影响的处置动作，如暂停回源、限速扫描或切换只读。验收要证明告警能在业务大面积超时前触发，并能区分四类故障的证据与处置记录。', '告警应对准故障类型'],
    ],
  },
  {
    name: m6Name('队列深度、重投、死信和消费者'),
    track,
    contentStatus: 'reviewed',
    minutes: 42,
    prerequisite: '已掌握 RabbitMQ ack、DLX 与 prefetch，能读取 ready、unacked 和死信队列指标。',
    goal: '能按 ready、unacked、delayed 与死信拆分队列健康度，计算消费容量并处置毒消息和消费者异常。',
    guidedPractice: '在测试队列持续生产并随机让消费者失败，采集 messages_ready、messages_unacknowledged、dead-letter 深度、redelivered 与消费耗时，绘制积压增长曲线。',
    independentPractice: '独立完成一次死信积压演练，要求先停止新增失败、隔离毒消息、修复消费者并限速重放，同时证明正常队列恢复。',
    commonErrors: [
      '只看 ready 忽略 unacked，消费者卡死时队列看似不涨但任务实际上没有完成。',
      '批量重放死信时没有限速和幂等校验，瞬间打垮下游或制造重复副作用。',
    ],
    sourceRefs: [
      'RabbitMQ Management and Monitoring. https://www.rabbitmq.com/docs/monitoring',
      'RabbitMQ Documentation: Dead lettering. https://www.rabbitmq.com/docs/dlx',
    ],
    steps: [
      ['三类队列计数', 'messages_ready 表示等待投递，messages_unacknowledged 表示已投递未确认，delayed 消息则尚未到路由时刻；消费者处理慢时 ready 下降但 unacked 积累，连接断开后未确认会回 ready。管理页面应同时观察三者与消费者数，不能只看队列总量。验证要暂停消费者处理但不关闭连接，确认 ready 与 unacked 的不同变化及 redelivered 标记，并保存三类计数的时间曲线。', '积压位置决定处置手段'],
      ['重投与毒消息', 'redelivered=true 表示消息曾被投递后重新入队，频繁重投通常来自异常、超时或错误 requeue；x-death 可记录被拒绝、过期或超限的路由历史。毒消息会让消费者反复占用 prefetch 并阻塞后续任务。验证应以 messageId 统计重投次数，超过上限后进入隔离队列，而不是继续高速循环并扩大下游失败。', '重投次数要带业务身份'],
      ['消费者健康与容量', '消费者注册数不等于有效处理能力，连接空闲、prefetch 行为、下游连接池耗尽都会让 unacked 高企。rabbitmqctl list_consumers 可查看队列与通道，结合应用处理耗时算单实例吞吐。验证要逐步增加并发直到吞吐平台出现，并记录首先饱和的 CPU、数据库或外部 API 及对应等待时间，比较完成数与注册数差异。', '有效消费者按完成量衡量'],
      ['积压追平估算', '追平时间近似为积压量除以生产与消费速率差，若生产大于消费则不会追平；死信重放还要计入额外流量。处置顺序先判断是否继续接单，再扩消费者、降低生产、拆分队列或限速重放，不能同时大改多项。验证要按分钟采样 ready、unacked、完成数，确认估算与实际收敛一致。', '用速率差判断能否恢复'],
      ['死信处置演练', '制造一种可修复死信和一种不可修复毒消息，先暂停重放、修正消费者与数据，再按每秒固定速率重放并观察死信深度、正常队列和业务唯一键。不可修复消息进入人工隔离区并告警。验收要求原生产链路恢复、死信只减少一次且无重复副作用。', '隔离、修复、限速、核验'],
    ],
  },
  {
    name: m6Name('Trace、告警、值班和容量报告'),
    track,
    contentStatus: 'reviewed',
    minutes: 45,
    prerequisite: '能在 Spring 或其他服务中采集日志、指标和 Trace，并理解 RED 与 USE 指标。',
    goal: '能为中间件链路设计关联 traceId、请求耗时、流量、错误与饱和度指标，形成可执行告警和值班交接材料。',
    guidedPractice: '为 API、Kafka 消费、Redis 访问和数据库连接池建立一条 Trace，注入一次慢 SQL 与一次消费重试，记录 traceId、span、RED 指标和日志关联结果。',
    independentPractice: '独立为中间件平台编写告警目录，逐条写明指标、阈值、持续时间、影响、第一处置和升级联系人，并完成一次模拟值班交接。',
    commonErrors: [
      '只告警 CPU 与进程存活，没有用户请求错误率、延迟和积压这类影响指标。',
      '告警阈值没有持续时间和分组标签，一次短暂抖动就产生大量重复通知。',
    ],
    sourceRefs: [
      'OpenTelemetry Documentation. https://opentelemetry.io/docs/',
      'Google SRE Workbook: Alerting on SLOs. https://sre.google/workbook/alerting-on-slos/',
    ],
    steps: [
      ['三类信号的职责', '指标适合聚合趋势与阈值，日志提供具体错误和数据，Trace 串联跨服务调用并给出各 span 耗时；三者通过 traceId、service.name、topic、group 等标签关联。只增加日志量不会自动得到因果关系，只有为入站请求创建 trace 并在中间件客户端传播上下文，才能沿调用树定位瓶颈。验证要能从一条失败请求跳到下游 span 和日志。', '信号要共享关联键'],
      ['RED 与中间件标签', '请求级 RED 指标包含 rate、errors、duration，中间件消费者还需 offset lag、unacked、pool waiting、cache hit 与 replication offset 等饱和度指标。标签基数是告警成本，topic 与 partition 可用于定位但不宜把高基数业务 ID 放进长期指标。验证应检查一条告警能否回答哪个服务、哪个分区或实例、从何时开始以及影响哪些业务，并保存通知、处置时间与责任人。', '指标标签服务排障动作'],
      ['告警设计', '告警应基于用户可见症状或即将耗尽的关键资源，设置持续窗口、分组与抑制，避免同一根因下几十条通知。错误预算型告警能反映影响程度，资源告警则用于提前干预；每条规则都要有对应运行手册链接。验证应回放历史故障时间线，检查告警先于大面积投诉触发且没有长时间风暴。', '先在历史数据上回放告警'],
      ['值班交接与决策边界', '交接材料写明当前未恢复告警、最近变更、容量余量、已知风险和禁止操作，值班者能据此选择限流、摘流、回滚或升级。对数据库 kill、broker 磁盘清理和队列清理这类高风险动作要写明审批与替代动作。验证由未参与故障的另一人按手册复现一次，记录卡点和修正内容。', '手册要经他人执行验证'],
      ['容量报告', '报告按服务列出峰值流量、资源使用、增长趋势、故障域余量、成本与扩容触发条件，并把结论绑定到实际变更预算。报告不是截图集合，每个容量判断要能回答何时达到阈值、扩容需要多久、缩容安全边界是什么。验收要抽查一条预测，在演练后对照实际曲线调整模型。', '容量结论必须可执行'],
    ],
  },
  {
    name: m6Name('故障注入、备份恢复和运行手册'),
    track,
    contentStatus: 'reviewed',
    minutes: 48,
    prerequisite: '完成本课程包前六阶段，能在隔离环境操作 Kafka、Redis、RabbitMQ、Nginx、Apollo 与连接池。',
    goal: '能设计覆盖数据、流量和配置的故障演练，按 RPO/RTO 验证备份恢复，并交付新人可执行的中间件运行手册。',
    guidedPractice: '为 Kafka broker 下线、Redis 主从切换、RabbitMQ 队列积压、Nginx 上游故障与 Apollo 错误配置排定演练顺序，逐项记录影响、发现、处置、恢复和业务对账结果。',
    independentPractice: '独立完成一份中间件运行手册，包含架构图、指标阈值、常用命令、备份位置、恢复步骤、回滚边界和过去演练证据。',
    commonErrors: [
      '演练只验证组件进程恢复，不核对消息重复、缓存缺失、数据库连接与业务对账。',
      '备份文件长期未实际恢复，所需版本、凭据或配置缺失，故障时才发现 RTO 无法满足。',
    ],
    sourceRefs: [
      'Apache Kafka Documentation: Basic Operations. https://kafka.apache.org/documentation/#basic_ops',
      'Redis Documentation: Persistence. https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/',
      'RabbitMQ Documentation: Monitoring. https://www.rabbitmq.com/docs/monitoring',
    ],
    steps: [
      ['演练场景与假设', '故障清单要覆盖单实例、单故障域、磁盘耗尽、配置错误、依赖慢和人为误操作，每个场景写明正常流量、预期影响、RPO、RTO 与停止条件。演练前把假设写成可观察量，例如允许重复消费但不允许订单丢失，而不是只写系统要稳定。验证应按风险排序，避免同时破坏多个独立保护层。', '场景先定义可接受损失'],
      ['备份与恢复证据', 'Kafka 主题配置和 ACL、Redis RDB/AOF、RabbitMQ 定义与消息、Apollo release 和 Nginx 配置都需要可恢复副本，并记录对应版本与密钥。恢复演练要在隔离环境执行，测量定位文件、校验、加载、连接切换和业务抽检时间。只有恢复出真实数据、完成业务对账并满足目标时间，才能证明备份有效，并记录失败时的回退动作。', '恢复时间要实测'],
      ['故障注入顺序', '先注入单一非生产组件故障，确认监控和手册有效，再扩大故障域；每一步只改变一个变量，记录开始时间、告警时间、人工介入和恢复时间。配置错误与资源耗尽应优先在灰度环境演练，禁止用生产密钥或真实用户数据。验证要保存命令、指标、日志摘录与决策记录。', '一次只注入一种故障'],
      ['恢复与业务对账', '组件恢复后检查 Kafka lag 与 ISR、Redis 命中与复制、RabbitMQ ready/unacked/DLX、Nginx 成功率、Apollo release 与 Hikari 池指标，再按业务唯一键核对订单、通知和配置结果。允许重复的系统必须证明幂等吸收，不允许丢失的系统必须证明事务或备份覆盖。验收以业务结果、数量差异和责任人确认而非绿色探针为准，并保存差异修正记录。', '技术恢复之后还要对账'],
      ['运行手册验收', '手册按发现、影响判断、止血、恢复、验证、复盘组织，命令带参数说明和风险标记，联系人、权限、备份路径和回滚 release 可直接找到。由未参与编写的值班者按手册完成一次演练，修正失败步骤；最后记录剩余风险与下次演练日期。新人能独立执行并通过业务对账，手册才算交付。', '由他人执行才算可用'],
    ],
  },
];
