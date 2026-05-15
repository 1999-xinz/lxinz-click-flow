import "./style.css"

import { useCallback, useEffect, useRef, useState } from "react"

import defaultFlows from "./prod-node-flows.json"

// Provide a minimal ambient `chrome` to satisfy TS in this environment
declare const chrome: any

type NodeStatus = "idle" | "running" | "success" | "failed" | "timeout"
type SelectorType = "css" | "xpath"

type QueryNode = {
  id: string
  type: "query"
  label: string
  selector: string
  selectorType: SelectorType
  checkType: "text" | "attribute"
  expectedValue: string
  attributeName: string
  exact: boolean
  status: NodeStatus
  actualValue?: string
  matched?: boolean
  reason?: string
  skipped?: boolean
}

type ActionNode = {
  id: string
  type: "action"
  label: string
  waitSelector: string
  waitSelectorType: SelectorType
  clickSelector: string
  clickSelectorType: SelectorType
  timeout: number
  status: NodeStatus
  reason?: string
}

type WorkflowNode = QueryNode | ActionNode

type WorkflowCard = {
  id: string
  name: string
  url: string
  nodes: WorkflowNode[]
  repeat: boolean
  collapsed?: boolean
  running?: boolean
}

const genId = () => Math.random().toString(36).slice(2, 9)

const createQueryNode = (): QueryNode => ({
  id: genId(),
  type: "query",
  label: "查询节点",
  selector: "",
  selectorType: "css",
  checkType: "text",
  expectedValue: "",
  attributeName: "",
  exact: false,
  status: "idle"
})

const createActionNode = (): ActionNode => ({
  id: genId(),
  type: "action",
  label: "操作节点",
  waitSelector: "",
  waitSelectorType: "css",
  clickSelector: "",
  clickSelectorType: "css",
  timeout: 10000,
  status: "idle"
})

const createCard = (): WorkflowCard => ({
  id: genId(),
  name: "新工作流",
  url: "",
  nodes: [],
  repeat: false,
  collapsed: false
})

const STORAGE_KEY = "lxz_workflow_cards"
const PAGE_HORIZONTAL_PADDING = 16
const LAYOUT_GAP = 16
const SIDEBAR_WIDTH = 240
const HEADER_SEARCH_OFFSET = 126
const SIDEBAR_TOP_OFFSET = 140
const CONTENT_LEFT_OFFSET = SIDEBAR_WIDTH + LAYOUT_GAP

const loadCards = (): WorkflowCard[] => {
  try {
    let raw = localStorage.getItem(STORAGE_KEY)

    // 如果本地没有配置，则使用 prod-node-flows.json 作为默认配置并持久化
    if (!raw) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(defaultFlows))
        raw = JSON.stringify(defaultFlows)
      } catch {
        // 写入或序列化失败则继续走空返回逻辑
      }
    }

    if (!raw) return []

    const cards: WorkflowCard[] = JSON.parse(raw)
    return cards.map((card) => ({
      ...card,
      repeat: card.repeat ?? false,
      collapsed: false,
      running: false,
      nodes: card.nodes.map((node) => {
        if (node.type === "query") {
          return {
            ...node,
            selectorType: node.selectorType ?? "css",
            exact: node.exact ?? false,
            status: "idle" as NodeStatus,
            actualValue: undefined,
            matched: undefined,
            reason: undefined,
            skipped: undefined
          }
        }

        return {
          ...node,
          waitSelectorType: node.waitSelectorType ?? "css",
          clickSelectorType: node.clickSelectorType ?? "css",
          status: "idle" as NodeStatus,
          reason: undefined
        }
      })
    }))
  } catch {
    return []
  }
}

const saveCards = (cards: WorkflowCard[]) => {
  const toSave = cards.map(({ running, ...card }) => ({
    ...card,
    nodes: card.nodes.map((node) => {
      const { status, ...rest } = node as any
      const { actualValue, matched, reason, skipped, ...clean } = rest
      return clean
    })
  }))
  localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave))
}

const waitForTabReady = (tabId: number, timeout = 30000): Promise<boolean> => {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener)
      resolve(false)
    }, timeout)
    const listener = (updatedTabId: number, changeInfo: any) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timer)
        chrome.tabs.onUpdated.removeListener(listener)
        resolve(true)
      }
    }
    chrome.tabs.onUpdated.addListener(listener)
  })
}

const sendMessageToTab = (tabId: number, message: any): Promise<any> => {
  return new Promise((resolve) => {
    let attempts = 0
    const tryConnect = () => {
      attempts++
      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime.lastError) {
          if (attempts < 8) {
            setTimeout(tryConnect, 600)
          } else {
            resolve({ error: chrome.runtime.lastError.message })
          }
          return
        }
        resolve(response)
      })
    }
    setTimeout(tryConnect, 800)
  })
}

const statusColors: Record<NodeStatus, string> = {
  idle: "text-[#858588]",
  running: "text-cyan-400",
  success: "text-emerald-400",
  failed: "text-rose-400",
  timeout: "text-amber-400"
}

const statusLabels: Record<NodeStatus, string> = {
  idle: "待执行",
  running: "执行中…",
  success: "成功",
  failed: "失败",
  timeout: "超时"
}

const StatusDot = ({ status }: { status: NodeStatus }) => (
  <span className={`text-xs font-medium ${statusColors[status]}`}>
    {status === "running" ? (
      <span className="inline-flex items-center gap-1">
        <span className="animate-spin">⟳</span>
        {statusLabels[status]}
      </span>
    ) : (
      statusLabels[status]
    )}
  </span>
)

const InputRow = ({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}) => (
  <div className="flex flex-col gap-0.5">
    <span className="text-[10px] uppercase tracking-wide text-[#858588]">
      {label}
    </span>
    {children}
  </div>
)

const baseInput =
  "w-full rounded border border-[#3a3b40] bg-[#181818] px-2 py-1 text-xs text-white placeholder:text-[#858588] focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400/20"

const validateAndNormalizeCards = (raw: unknown): WorkflowCard[] => {
  if (!Array.isArray(raw)) {
    throw new Error("JSON 顶层必须是工作流数组")
  }

  return raw.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new Error(`第 ${index + 1} 个工作流不是有效对象`)
    }

    const card = item as Record<string, any>
    const nodes = Array.isArray(card.nodes) ? card.nodes : []

    return {
      id: typeof card.id === "string" && card.id.trim() ? card.id : genId(),
      name:
        typeof card.name === "string" && card.name.trim()
          ? card.name
          : `工作流${index + 1}`,
      url: typeof card.url === "string" ? card.url : "",
      repeat: Boolean(card.repeat),
      collapsed: false,
      running: false,
      nodes: nodes.map((node, nodeIndex) => {
        if (!node || typeof node !== "object") {
          throw new Error(
            `第 ${index + 1} 个工作流的第 ${nodeIndex + 1} 个节点不是有效对象`
          )
        }

        const record = node as Record<string, any>

        if (record.type === "action") {
          return {
            id:
              typeof record.id === "string" && record.id.trim()
                ? record.id
                : genId(),
            type: "action" as const,
            label:
              typeof record.label === "string" && record.label.trim()
                ? record.label
                : `操作节点${nodeIndex + 1}`,
            waitSelector:
              typeof record.waitSelector === "string"
                ? record.waitSelector
                : "",
            waitSelectorType:
              record.waitSelectorType === "xpath" ? "xpath" : "css",
            clickSelector:
              typeof record.clickSelector === "string"
                ? record.clickSelector
                : "",
            clickSelectorType:
              record.clickSelectorType === "xpath" ? "xpath" : "css",
            timeout:
              typeof record.timeout === "number" &&
              Number.isFinite(record.timeout)
                ? record.timeout
                : 10000,
            status: "idle" as NodeStatus,
            reason: undefined
          }
        }

        if (record.type !== "query") {
          throw new Error(
            `第 ${index + 1} 个工作流的第 ${nodeIndex + 1} 个节点类型无效`
          )
        }

        return {
          id:
            typeof record.id === "string" && record.id.trim()
              ? record.id
              : genId(),
          type: "query" as const,
          label:
            typeof record.label === "string" && record.label.trim()
              ? record.label
              : `查询节点${nodeIndex + 1}`,
          selector: typeof record.selector === "string" ? record.selector : "",
          selectorType: record.selectorType === "xpath" ? "xpath" : "css",
          checkType: record.checkType === "attribute" ? "attribute" : "text",
          expectedValue:
            typeof record.expectedValue === "string"
              ? record.expectedValue
              : "",
          attributeName:
            typeof record.attributeName === "string"
              ? record.attributeName
              : "",
          exact: Boolean(record.exact),
          status: "idle" as NodeStatus,
          actualValue: undefined,
          matched: undefined,
          reason: undefined,
          skipped: undefined
        }
      })
    }
  })
}

const QueryNodeCard = ({
  node,
  onUpdate,
  onDelete,
  onCancelWait
}: {
  node: QueryNode
  onUpdate: (patch: Partial<QueryNode>) => void
  onDelete: () => void
  onCancelWait: () => void
}) => {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[#34363a] bg-[#25262a] p-3">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
          ◈ 查询节点
        </span>
        <div className="flex items-center gap-2">
          <StatusDot status={node.status} />
          <button
            onClick={onDelete}
            className="text-sm leading-none text-[#858588] transition hover:text-rose-400"
            title="删除节点">
            ✕
          </button>
        </div>
      </div>

      <InputRow label="节点名称">
        <input
          className={baseInput}
          value={node.label}
          onChange={(e) => onUpdate({ label: e.target.value })}
          placeholder="节点名称"
        />
      </InputRow>

      <div className="flex gap-2">
        <div className="w-24">
          <InputRow label="定位类型">
            <select
              className={baseInput}
              value={node.selectorType}
              onChange={(e) =>
                onUpdate({ selectorType: e.target.value as SelectorType })
              }>
              <option value="css">CSS</option>
              <option value="xpath">XPath</option>
            </select>
          </InputRow>
        </div>
        <div className="flex-1">
          <InputRow label="元素定位表达式">
            <input
              className={baseInput}
              value={node.selector}
              onChange={(e) => onUpdate({ selector: e.target.value })}
              placeholder={
                node.selectorType === "xpath"
                  ? "如: //div[@id='app']"
                  : "如: #app .item"
              }
            />
          </InputRow>
        </div>
      </div>

      <div className="flex gap-2">
        <div className="flex-1">
          <InputRow label="判断类型">
            <select
              className={baseInput}
              value={node.checkType}
              onChange={(e) =>
                onUpdate({ checkType: e.target.value as "text" | "attribute" })
              }>
              <option value="text">文本内容</option>
              <option value="attribute">属性值</option>
            </select>
          </InputRow>
        </div>
        {node.checkType === "attribute" && (
          <div className="flex-1">
            <InputRow label="属性名">
              <input
                className={baseInput}
                value={node.attributeName}
                onChange={(e) => onUpdate({ attributeName: e.target.value })}
                placeholder="如: class / data-status"
              />
            </InputRow>
          </div>
        )}
      </div>

      <InputRow label="期望值">
        <input
          className={baseInput}
          value={node.expectedValue}
          onChange={(e) => onUpdate({ expectedValue: e.target.value })}
          placeholder="期望匹配的内容"
        />
      </InputRow>

      <div className="flex gap-3 items-center flex-wrap">
        <label className="flex items-center gap-1 cursor-pointer">
          <input
            type="checkbox"
            checked={node.exact}
            onChange={(e) => onUpdate({ exact: e.target.checked })}
            className="accent-purple-500"
          />
          <span className="text-xs text-white">精确匹配</span>
        </label>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[11px] text-[#858588]">
            未命中时将持续等待，手动取消可直接跳过
          </span>
          {node.status === "running" && (
            <button
              onClick={onCancelWait}
              className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20">
              取消等待并跳过
            </button>
          )}
        </div>
      </div>

      {node.status !== "idle" && node.status !== "running" && (
        <div className="flex flex-col gap-0.5 rounded-lg border border-[#34363a] bg-[#181818] px-2 py-1.5 text-[11px]">
          <div className="flex items-center gap-1.5">
            <span className="text-[#858588]">实际值：</span>
            <span className="break-all text-white">
              {node.actualValue ?? "(空)"}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[#858588]">匹配：</span>
            <span
              className={
                node.skipped
                  ? "font-medium text-amber-300"
                  : node.matched
                    ? "font-medium text-emerald-400"
                    : "text-rose-400"
              }>
              {node.skipped
                ? "↷ 已跳过"
                : node.matched
                  ? "✓ 已匹配"
                  : "✗ 未匹配"}
            </span>
          </div>
          {node.reason && (
            <div
              className={`break-all pt-0.5 ${
                node.skipped ? "text-amber-300" : "text-rose-400"
              }`}>
              {node.reason}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const ActionNodeCard = ({
  node,
  onUpdate,
  onDelete
}: {
  node: ActionNode
  onUpdate: (patch: Partial<ActionNode>) => void
  onDelete: () => void
}) => {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-[#34363a] bg-[#25262a] p-3">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
          ⚡ 操作节点
        </span>
        <div className="flex items-center gap-2">
          <StatusDot status={node.status} />
          <button
            onClick={onDelete}
            className="text-sm leading-none text-[#858588] transition hover:text-rose-400"
            title="删除节点">
            ✕
          </button>
        </div>
      </div>

      <InputRow label="节点名称">
        <input
          className={baseInput}
          value={node.label}
          onChange={(e) => onUpdate({ label: e.target.value })}
          placeholder="节点名称"
        />
      </InputRow>

      <div className="flex gap-2">
        <div className="w-24">
          <InputRow label="等待类型">
            <select
              className={baseInput}
              value={node.waitSelectorType}
              onChange={(e) =>
                onUpdate({ waitSelectorType: e.target.value as SelectorType })
              }>
              <option value="css">CSS</option>
              <option value="xpath">XPath</option>
            </select>
          </InputRow>
        </div>
        <div className="flex-1">
          <InputRow label="等待元素（出现后继续）">
            <input
              className={baseInput}
              value={node.waitSelector}
              onChange={(e) => onUpdate({ waitSelector: e.target.value })}
              placeholder={
                node.waitSelectorType === "xpath"
                  ? "如: //button[contains(.,'提交')]"
                  : "等待加载的元素 CSS 选择器"
              }
            />
          </InputRow>
        </div>
      </div>

      <div className="flex gap-2">
        <div className="w-24">
          <InputRow label="点击类型">
            <select
              className={baseInput}
              value={node.clickSelectorType}
              onChange={(e) =>
                onUpdate({ clickSelectorType: e.target.value as SelectorType })
              }>
              <option value="css">CSS</option>
              <option value="xpath">XPath</option>
            </select>
          </InputRow>
        </div>
        <div className="flex-1">
          <InputRow label="点击元素">
            <input
              className={baseInput}
              value={node.clickSelector}
              onChange={(e) => onUpdate({ clickSelector: e.target.value })}
              placeholder={
                node.clickSelectorType === "xpath"
                  ? "如: //a[@data-action='next']"
                  : "需要点击的元素 CSS 选择器"
              }
            />
          </InputRow>
        </div>
      </div>

      <div className="flex items-center justify-end gap-1">
        <span className="text-[10px] text-[#858588]">超时(ms)</span>
        <input
          type="number"
          className={`${baseInput} w-24`}
          value={node.timeout}
          onChange={(e) => onUpdate({ timeout: Number(e.target.value) })}
        />
      </div>

      {node.status !== "idle" && node.status !== "running" && node.reason && (
        <div className="break-all rounded-lg border border-[#34363a] bg-[#181818] px-2 py-1 text-[11px] text-white">
          {node.reason}
        </div>
      )}
    </div>
  )
}

const WorkflowCardView = ({
  card,
  onUpdate,
  onDelete,
  onExecute,
  onCancelQueryWait
}: {
  card: WorkflowCard
  onUpdate: (patch: Partial<WorkflowCard>) => void
  onDelete: () => void
  onExecute: () => void
  onCancelQueryWait: (nodeId: string) => void
}) => {
  const updateNode = useCallback(
    (nodeId: string, patch: Partial<WorkflowNode>) => {
      onUpdate({
        nodes: card.nodes.map((n) =>
          n.id === nodeId ? ({ ...n, ...patch } as WorkflowNode) : n
        )
      })
    },
    [card.nodes, onUpdate]
  )

  const deleteNode = useCallback(
    (nodeId: string) => {
      onUpdate({ nodes: card.nodes.filter((n) => n.id !== nodeId) })
    },
    [card.nodes, onUpdate]
  )

  const addNode = (type: "query" | "action") => {
    const node = type === "query" ? createQueryNode() : createActionNode()
    onUpdate({ nodes: [...card.nodes, node] })
  }

  const confirmDelete = () => {
    const targetName = card.name?.trim() || "该工作流"
    if (window.confirm(`确认删除「${targetName}」吗？`)) {
      onDelete()
    }
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-[22px] border border-[#34363a] bg-[#25262a]">
      <div className="flex flex-col gap-2 border-b border-[#34363a] bg-[#25262a] px-3 py-2.5">
        <div className="flex items-center gap-2">
          <input
            className="flex-1 border-none bg-transparent text-sm font-semibold text-white outline-none placeholder:text-[#858588]"
            value={card.name}
            onChange={(e) => onUpdate({ name: e.target.value })}
            placeholder="工作流名称"
          />
          <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-[#d4d4d4]">
            <input
              type="checkbox"
              checked={card.repeat}
              onChange={(e) => onUpdate({ repeat: e.target.checked })}
              className="accent-cyan-400"
            />
            循环执行
          </label>
          <button
            onClick={() => onUpdate({ collapsed: !card.collapsed })}
            className="px-1 text-xs text-[#858588] transition hover:text-white"
            title={card.collapsed ? "展开操作区域" : "折叠操作区域"}>
            {card.collapsed ? "展开" : "折叠"}
          </button>
          <button
            onClick={confirmDelete}
            className="px-1 text-xs text-[#858588] transition hover:text-rose-300"
            title="删除工作流">
            删除
          </button>
        </div>
        <div className="flex items-center gap-2">
          <input
            className={`${baseInput} flex-1`}
            value={card.url}
            onChange={(e) => onUpdate({ url: e.target.value })}
            placeholder="目标页面 URL"
          />
          <button
            onClick={onExecute}
            disabled={!card.running && !card.url}
            className="shrink-0 rounded-lg bg-cyan-500 px-3 py-1 text-xs font-semibold text-black transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-[#34363a] disabled:text-[#858588]">
            {card.running ? "停止" : "执行"}
          </button>
        </div>
      </div>

      {!card.collapsed && (
        <div className="min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-2 bg-[rgb(60,70,80)]/50">
          {card.nodes.length === 0 && (
            <p className="py-2 text-center text-xs text-[#858588]">
              暂无执行节点，点击下方按钮添加
            </p>
          )}

          {card.nodes.map((node, idx) => (
            <div key={node.id} className="flex gap-2">
              <div className="flex flex-col items-center pt-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#181818] text-[10px] font-medium text-white">
                  {idx + 1}
                </span>
                {idx < card.nodes.length - 1 && (
                  <div className="mt-1 min-h-[8px] w-px flex-1 bg-[#34363a]" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                {node.type === "query" ? (
                  <QueryNodeCard
                    node={node as QueryNode}
                    onUpdate={(patch) => updateNode(node.id, patch)}
                    onDelete={() => deleteNode(node.id)}
                    onCancelWait={() => onCancelQueryWait(node.id)}
                  />
                ) : (
                  <ActionNodeCard
                    node={node as ActionNode}
                    onUpdate={(patch) => updateNode(node.id, patch)}
                    onDelete={() => deleteNode(node.id)}
                  />
                )}
              </div>
            </div>
          ))}

          <div className="flex gap-2 pt-1">
            <button
              onClick={() => addNode("action")}
              className="flex-1 rounded-xl border border-dashed border-[#3a3b40] bg-[#181818] py-1.5 text-xs font-medium text-cyan-300 transition-colors hover:bg-[#202124]">
              + 操作节点
            </button>
            <button
              onClick={() => addNode("query")}
              className="flex-1 rounded-xl border border-dashed border-[#3a3b40] bg-[#181818] py-1.5 text-xs font-medium text-violet-300 transition-colors hover:bg-[#202124]">
              + 查询节点
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function WorkflowManager() {
  const [cards, setCards] = useState<WorkflowCard[]>([])
  const [runningAll, setRunningAll] = useState(false)
  const [selectedCardIds, setSelectedCardIds] = useState<string[]>([])
  const [searchKeyword, setSearchKeyword] = useState("")
  const [activeDirectoryId, setActiveDirectoryId] = useState<string>("")
  const [showImportModal, setShowImportModal] = useState(false)
  const [importText, setImportText] = useState("")
  const [importError, setImportError] = useState("")
  const [importSuccess, setImportSuccess] = useState("")
  const [isImportValidating, setIsImportValidating] = useState(false)
  const [pendingImportCards, setPendingImportCards] = useState<
    WorkflowCard[] | null
  >(null)
  const cardsRef = useRef<WorkflowCard[]>([])
  const stopFlagsRef = useRef<Record<string, boolean>>({})
  const executionSessionsRef = useRef<Record<string, number>>({})
  const activeTabsRef = useRef<Record<string, number>>({})
  const activeQueryRequestsRef = useRef<
    Record<string, { nodeId: string; requestId: string } | undefined>
  >({})
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const cardElementRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const hasRunnableCards = cards.some((card) => card.url)
  const runnableSelectedCards = cards.filter(
    (card) => selectedCardIds.includes(card.id) && card.url
  )
  const hasRunnableSelectedCards = runnableSelectedCards.length > 0
  const filteredCards = cards.filter((card) =>
    card.name.toLowerCase().includes(searchKeyword.trim().toLowerCase())
  )

  useEffect(() => {
    cardsRef.current = cards
  }, [cards])

  useEffect(() => {
    setCards(loadCards())
  }, [])

  useEffect(() => {
    if (cards.length > 0 || localStorage.getItem(STORAGE_KEY)) {
      saveCards(cards)
    }
  }, [cards])

  useEffect(() => {
    if (runningAll && !cards.some((card) => card.running)) {
      setRunningAll(false)
    }
  }, [cards, runningAll])

  useEffect(() => {
    setSelectedCardIds((prev) =>
      prev.filter((cardId) => cards.some((card) => card.id === cardId))
    )
  }, [cards])

  useEffect(() => {
    if (!filteredCards.length) {
      setActiveDirectoryId("")
      return
    }

    setActiveDirectoryId((prev) => {
      if (prev && filteredCards.some((card) => card.id === prev)) {
        return prev
      }
      return filteredCards[0]?.id ?? ""
    })
  }, [filteredCards])

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container || !filteredCards.length) return

    const handleScroll = () => {
      const containerTop = container.getBoundingClientRect().top
      let currentId = filteredCards[0]?.id ?? ""
      let minOffset = Number.POSITIVE_INFINITY

      for (const card of filteredCards) {
        const element = cardElementRefs.current[card.id]
        if (!element) continue

        const offset = Math.abs(
          element.getBoundingClientRect().top - containerTop - 12
        )

        if (offset < minOffset) {
          minOffset = offset
          currentId = card.id
        }
      }

      setActiveDirectoryId(currentId)
    }

    handleScroll()
    container.addEventListener("scroll", handleScroll, { passive: true })

    return () => {
      container.removeEventListener("scroll", handleScroll)
    }
  }, [filteredCards])

  const updateCards = useCallback(
    (updater: (prev: WorkflowCard[]) => WorkflowCard[]) => {
      setCards((prev) => {
        const next = updater(prev)
        cardsRef.current = next
        return next
      })
    },
    []
  )

  const getNextWorkflowName = (existingCards: WorkflowCard[]) => {
    const maxIndex = existingCards.reduce((max, card) => {
      const match = card.name.match(/^工作流(\d+)$/)
      if (!match) return max
      return Math.max(max, Number(match[1]))
    }, 0)
    return `工作流${maxIndex + 1}`
  }

  const addCard = () => {
    updateCards((prev) => [
      ...prev,
      {
        ...createCard(),
        name: getNextWorkflowName(prev)
      }
    ])
  }

  const deleteCard = (cardId: string) => {
    stopFlagsRef.current[cardId] = true
    updateCards((prev) => prev.filter((c) => c.id !== cardId))
  }

  const updateCard = (cardId: string, patch: Partial<WorkflowCard>) => {
    updateCards((prev) =>
      prev.map((c) => (c.id === cardId ? { ...c, ...patch } : c))
    )
  }

  const requestStopCard = (cardId: string) => {
    stopFlagsRef.current[cardId] = true
  }

  const isSessionCurrent = (cardId: string, sessionId: number) =>
    executionSessionsRef.current[cardId] === sessionId

  const updateCardIfSessionCurrent = (
    cardId: string,
    sessionId: number,
    updater: (card: WorkflowCard) => WorkflowCard
  ) => {
    if (!isSessionCurrent(cardId, sessionId)) return

    updateCards((prev) =>
      prev.map((card) => (card.id === cardId ? updater(card) : card))
    )
  }

  const resetCardExecutionStates = (targetCardIds?: string[]) => {
    const targetIds = new Set(
      targetCardIds && targetCardIds.length
        ? targetCardIds
        : cardsRef.current.map((card) => card.id)
    )

    targetIds.forEach((cardId) => {
      stopFlagsRef.current[cardId] = false
      executionSessionsRef.current[cardId] =
        (executionSessionsRef.current[cardId] ?? 0) + 1
      delete activeQueryRequestsRef.current[cardId]
    })

    setRunningAll(false)
    updateCards((prev) =>
      prev.map((card) =>
        targetIds.has(card.id)
          ? {
              ...card,
              running: false,
              nodes: card.nodes.map((node) => ({
                ...node,
                status: "idle" as NodeStatus,
                actualValue: undefined,
                matched: undefined,
                reason: undefined,
                skipped: undefined
              }))
            }
          : card
      )
    )
  }

  const closeImportModal = () => {
    setShowImportModal(false)
    setImportText("")
    setImportError("")
    setImportSuccess("")
    setIsImportValidating(false)
    setPendingImportCards(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ""
    }
  }

  const parseImportCards = (sourceText: string) => {
    const trimmed = sourceText.trim()
    if (!trimmed) {
      throw new Error("请先粘贴 JSON 内容或选择 JSON 文件")
    }

    const parsed = JSON.parse(trimmed)
    return validateAndNormalizeCards(parsed)
  }

  const handleImportTextValidate = () => {
    setIsImportValidating(false)
    try {
      const nextCards = parseImportCards(importText)
      setPendingImportCards(nextCards)
      setImportError("")
      setImportSuccess(`JSON 校验通过，共 ${nextCards.length} 个工作流`)
    } catch (error) {
      setPendingImportCards(null)
      setImportSuccess("")
      setImportError(
        error instanceof Error ? error.message : "JSON 校验失败，请检查格式"
      )
    }
  }

  const handleImportFile = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0]
    if (!file) return

    try {
      const fileText = await file.text()
      setImportText(fileText)
      const nextCards = parseImportCards(fileText)
      setIsImportValidating(false)
      setPendingImportCards(nextCards)
      setImportError("")
      setImportSuccess(
        `已读取文件「${file.name}」，共 ${nextCards.length} 个工作流`
      )
    } catch (error) {
      setPendingImportCards(null)
      setImportSuccess("")
      setIsImportValidating(false)
      setImportError(
        error instanceof Error ? error.message : "文件读取或解析失败"
      )
    }
  }

  const applyImportedCards = () => {
    if (!pendingImportCards) return

    const normalizedImportedCards = pendingImportCards.map((card) => ({
      ...card,
      collapsed: false
    }))

    resetCardExecutionStates()
    setSelectedCardIds([])
    setSearchKeyword("")
    setCards(normalizedImportedCards)
    cardsRef.current = normalizedImportedCards
    closeImportModal()
  }

  useEffect(() => {
    if (!showImportModal) return

    const trimmed = importText.trim()
    if (!trimmed) {
      setIsImportValidating(false)
      setPendingImportCards(null)
      setImportError("")
      setImportSuccess("")
      return
    }

    setIsImportValidating(true)
    setImportError("")
    setImportSuccess("正在自动校验 JSON 内容…")

    const timer = window.setTimeout(() => {
      try {
        const nextCards = parseImportCards(importText)
        setPendingImportCards(nextCards)
        setImportError("")
        setImportSuccess(`JSON 校验通过，共 ${nextCards.length} 个工作流`)
      } catch (error) {
        setPendingImportCards(null)
        setImportSuccess("")
        setImportError(
          error instanceof Error ? error.message : "JSON 校验失败，请检查格式"
        )
      } finally {
        setIsImportValidating(false)
      }
    }, 320)

    return () => {
      window.clearTimeout(timer)
    }
  }, [importText, showImportModal])

  const toggleCardSelected = (cardId: string) => {
    setSelectedCardIds((prev) =>
      prev.includes(cardId)
        ? prev.filter((id) => id !== cardId)
        : [...prev, cardId]
    )
  }

  const handleExecuteSelected = () => {
    const targetCards = cardsRef.current.filter((card) =>
      selectedCardIds.includes(card.id)
    )
    if (!targetCards.length) return

    targetCards.forEach((card) => {
      if (!card.url) return

      if (card.running) {
        requestStopCard(card.id)
        return
      }

      void executeCard(card.id)
    })
  }

  const executeCard = async (cardId: string) => {
    const card = cardsRef.current.find((c) => c.id === cardId)
    if (!card || !card.url || card.running) return

    stopFlagsRef.current[cardId] = false
    const sessionId = (executionSessionsRef.current[cardId] ?? 0) + 1
    executionSessionsRef.current[cardId] = sessionId
    delete activeQueryRequestsRef.current[cardId]

    updateCardIfSessionCurrent(cardId, sessionId, (c) => ({
      ...c,
      running: true,
      nodes: c.nodes.map((n) => ({
        ...n,
        status: "idle" as NodeStatus,
        actualValue: undefined,
        matched: undefined,
        reason: undefined,
        skipped: undefined
      }))
    }))

    let tab: any
    try {
      tab = await chrome.tabs.create({ url: card.url, active: false })
    } catch {
      updateCardIfSessionCurrent(cardId, sessionId, (c) => ({
        ...c,
        running: false
      }))
      return
    }

    const tabId = tab.id!
    activeTabsRef.current[cardId] = tabId
    const ready = await waitForTabReady(tabId)
    if (!ready) {
      updateCardIfSessionCurrent(cardId, sessionId, (c) => ({
        ...c,
        running: false
      }))
      return
    }

    try {
      let keepRepeating = false
      do {
        keepRepeating = false
        const currentCard = cardsRef.current.find((c) => c.id === cardId)
        if (!currentCard) break

        if (currentCard.nodes.length === 0) {
          break
        }

        let runFailed = false

        for (const node of currentCard.nodes) {
          if (
            stopFlagsRef.current[cardId] ||
            !isSessionCurrent(cardId, sessionId)
          ) {
            runFailed = true
            break
          }

          updateCardIfSessionCurrent(cardId, sessionId, (c) => ({
            ...c,
            nodes: c.nodes.map((n) =>
              n.id === node.id ? { ...n, status: "running" as NodeStatus } : n
            )
          }))

          let result: any
          if (node.type === "action") {
            result = await sendMessageToTab(tabId, {
              type: "EXECUTE_ACTION",
              waitSelector: node.waitSelector,
              waitSelectorType: node.waitSelectorType,
              clickSelector: node.clickSelector,
              clickSelectorType: node.clickSelectorType,
              timeout: node.timeout
            })

            const hasError = Boolean(result?.error)
            const clicked = Boolean(result?.clicked)
            const status: NodeStatus = hasError
              ? "failed"
              : clicked
                ? "success"
                : "failed"

            updateCardIfSessionCurrent(cardId, sessionId, (c) => ({
              ...c,
              nodes: c.nodes.map((n) =>
                n.id === node.id
                  ? ({
                      ...n,
                      status,
                      reason:
                        result?.reason ??
                        result?.error ??
                        (clicked ? "点击成功" : "点击失败")
                    } as ActionNode)
                  : n
              )
            }))

            if (hasError || !clicked) {
              runFailed = true
              break
            }
          } else {
            const requestId = `${cardId}:${node.id}:${Date.now()}`
            activeQueryRequestsRef.current[cardId] = {
              nodeId: node.id,
              requestId
            }

            result = await sendMessageToTab(tabId, {
              type: "EXECUTE_QUERY",
              requestId,
              selector: node.selector,
              selectorType: node.selectorType,
              checkType: node.checkType,
              expectedValue: node.expectedValue,
              attributeName: node.attributeName,
              exact: node.exact
            })

            if (
              activeQueryRequestsRef.current[cardId]?.requestId === requestId
            ) {
              delete activeQueryRequestsRef.current[cardId]
            }

            const hasError = Boolean(result?.error)
            const skipped = Boolean(result?.skipped)
            const status: NodeStatus = hasError ? "failed" : "success"

            updateCardIfSessionCurrent(cardId, sessionId, (c) => ({
              ...c,
              nodes: c.nodes.map((n) =>
                n.id === node.id
                  ? ({
                      ...n,
                      status,
                      actualValue: result?.actualValue,
                      matched: result?.matched,
                      reason: result?.reason ?? result?.error,
                      skipped
                    } as QueryNode)
                  : n
              )
            }))

            if (hasError) {
              runFailed = true
              break
            }
          }
        }

        const latestCard = cardsRef.current.find((c) => c.id === cardId)
        keepRepeating =
          Boolean(latestCard?.repeat) &&
          !runFailed &&
          !stopFlagsRef.current[cardId] &&
          Boolean(latestCard?.nodes.length)
      } while (keepRepeating)
    } finally {
      stopFlagsRef.current[cardId] = false
      delete activeQueryRequestsRef.current[cardId]
      updateCardIfSessionCurrent(cardId, sessionId, (c) => ({
        ...c,
        running: false
      }))
    }
  }

  const handleExecuteCard = (cardId: string) => {
    const card = cardsRef.current.find((c) => c.id === cardId)
    if (!card) return
    if (card.running) {
      requestStopCard(cardId)
      return
    }
    void executeCard(cardId)
  }

  const handleExecuteAll = () => {
    if (runningAll) {
      cardsRef.current.forEach((card) => {
        if (card.running) {
          requestStopCard(card.id)
        }
      })
      setRunningAll(false)
      return
    }

    const runnableCards = cardsRef.current.filter((card) => card.url)
    if (!runnableCards.length) return

    setRunningAll(true)
    runnableCards.forEach((card) => {
      if (!card.running) {
        void executeCard(card.id)
      }
    })
  }

  const handleDirectoryJump = (cardId: string) => {
    const target = cardElementRefs.current[cardId]
    if (!target) return

    setActiveDirectoryId(cardId)
    target.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const handleCancelQueryWait = async (cardId: string, nodeId: string) => {
    const activeQuery = activeQueryRequestsRef.current[cardId]
    const tabId = activeTabsRef.current[cardId]

    if (!activeQuery || activeQuery.nodeId !== nodeId || !tabId) return

    await sendMessageToTab(tabId, {
      type: "CANCEL_QUERY_WAIT",
      requestId: activeQuery.requestId
    })
  }

  const sidebarStyle = {
    position: "fixed" as const,
    left: PAGE_HORIZONTAL_PADDING,
    top: SIDEBAR_TOP_OFFSET,
    width: SIDEBAR_WIDTH,
    zIndex: 50
  }

  const contentStyle = {
    marginLeft: CONTENT_LEFT_OFFSET,
    width: `calc(100% - ${CONTENT_LEFT_OFFSET}px)`
  }

  return (
    <div className="h-screen w-full overflow-hidden bg-[#181818] text-white">
      <div className="fixed inset-x-0 top-0 z-[60] bg-[#181818]/95 backdrop-blur">
        <div className="border-b border-[#34363a] bg-[#181818] px-4 py-3">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-sm font-semibold text-white">
                Lxinz Click Flow
              </h1>
              <p className="text-[10px] text-[#858588]">
                Lxinz Click Flow 是一个 Chrome
                插件，旨在帮助用户通过可视化界面创建和管理自动化工作流。用户可以轻松地将不同的操作节点连接起来，实现复杂的自动化任务。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowImportModal(true)}
                title="导入 JSON 配置"
                className="shrink-0 min-w-[120px] rounded-lg border border-[#3a3b40] bg-[#25262a] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#2b2c31]">
                导入 JSON 配置
              </button>
              <button
                onClick={() => resetCardExecutionStates()}
                title="刷新当前执行状态"
                className="shrink-0 min-w-[148px] rounded-lg border border-[#3a3b40] bg-[#25262a] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#2b2c31]">
                刷新执行状态
              </button>
              <button
                onClick={handleExecuteSelected}
                disabled={!hasRunnableSelectedCards}
                title="执行勾选的工作流"
                className={`shrink-0 min-w-[132px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  hasRunnableSelectedCards
                    ? "border border-[#3a3b40] bg-[#25262a] text-white hover:bg-[#2b2c31]"
                    : "cursor-not-allowed border border-[#3a3b40] bg-[#25262a] text-[#858588]"
                }`}>
                执行勾选工作流
              </button>
              <button
                onClick={handleExecuteAll}
                disabled={!runningAll && !hasRunnableCards}
                title={runningAll ? "停止所有工作流" : "执行所有工作流"}
                className={`shrink-0 min-w-[112px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  !runningAll && !hasRunnableCards
                    ? "cursor-not-allowed border border-[#3a3b40] bg-[#25262a] text-[#858588]"
                    : "border border-emerald-500 bg-emerald-500 text-black hover:bg-emerald-400"
                }`}>
                {runningAll ? "停止所有工作流" : "执行所有工作流"}
              </button>
              <button
                onClick={addCard}
                className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-medium text-black transition-colors hover:bg-cyan-400">
                + 新增工作流
              </button>
            </div>
          </div>
        </div>

        <div className="border-b border-[#34363a] bg-[#181818] px-4 py-3">
          <div className="w-full">
            <div style={contentStyle}>
              <input
                className="w-full rounded-xl border border-[#3a3b40] bg-[#25262a] px-3 py-2 text-xs text-white placeholder:text-[#858588] transition focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400/20"
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                placeholder="搜索工作流名称"
              />
            </div>
          </div>
        </div>
      </div>

      <div style={sidebarStyle}>
        <div className="rounded-[24px] border border-[#34363a] bg-[#25262a] px-3 py-3">
          <div className="flex items-center justify-between gap-2 pb-2">
            <div>
              <h2 className="text-xs font-semibold text-white">工作流目录</h2>
              <p className="text-[10px] text-[#858588]">点击名称快速定位卡片</p>
            </div>
            <span className="rounded-full bg-[#181818] px-2 py-0.5 text-[10px] text-white">
              {filteredCards.length}
            </span>
          </div>

          {filteredCards.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#3a3b40] bg-[#181818] px-3 py-5 text-center text-[11px] text-[#858588]">
              暂无可定位的工作流
            </div>
          ) : (
            <div className="max-h-[calc(100vh-120px)] overflow-y-auto pr-1 hide-scrollbar">
              <div className="flex flex-col gap-1.5">
                {filteredCards.map((card, index) => {
                  const isActive = activeDirectoryId === card.id

                  return (
                    <button
                      key={card.id}
                      onClick={() => handleDirectoryJump(card.id)}
                      className={`group flex w-full items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition-all ${
                        isActive
                          ? "border-cyan-400 bg-[#30353a]"
                          : "border-[#34363a] bg-[#181818] hover:bg-[#202124]"
                      }`}>
                      <span
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-medium ${
                          isActive
                            ? "bg-cyan-400 text-black"
                            : "bg-[#25262a] text-white group-hover:bg-[#303136]"
                        }`}>
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate text-xs font-medium ${"text-white"}`}>
                          {card.name || `未命名工作流 ${index + 1}`}
                        </span>
                        <span className="mt-0.5 block truncate text-[10px] text-[#858588]">
                          {card.url || "未设置目标页面 URL"}
                        </span>
                      </span>
                      <label
                        onClick={(event) => event.stopPropagation()}
                        className={`mt-0.5 flex shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-semibold transition ${
                          selectedCardIds.includes(card.id)
                            ? "border-[#4a4b50] bg-[#303136] text-white"
                            : "border-[#3a3b40] bg-[#25262a] text-white hover:bg-[#303136]"
                        }`}>
                        <input
                          type="checkbox"
                          checked={selectedCardIds.includes(card.id)}
                          onChange={() => toggleCardSelected(card.id)}
                          className="h-3.5 w-3.5 cursor-pointer accent-amber-500"
                        />
                        执行
                      </label>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      <div
        className="h-full overflow-hidden px-4 pb-3"
        style={{ paddingTop: HEADER_SEARCH_OFFSET }}>
        <div className="h-full w-full">
          <div
            style={contentStyle}
            className="h-full min-w-0 overflow-hidden rounded-2xl border border-[#34363a] bg-[#181818]">
            <div
              ref={scrollContainerRef}
              className="min-h-0 h-full overflow-y-auto hide-scrollbar p-3">
              {cards.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3">
                  <span className="text-4xl">📋</span>
                  <p className="text-sm text-[#858588]">还没有工作流</p>
                  <button
                    onClick={addCard}
                    className="rounded-lg bg-cyan-500 px-4 py-2 text-xs text-black transition-colors hover:bg-cyan-400">
                    创建第一个工作流
                  </button>
                </div>
              ) : filteredCards.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 gap-2">
                  <p className="text-sm text-[#858588]">未找到匹配的工作流</p>
                  <button
                    onClick={() => setSearchKeyword("")}
                    className="rounded-lg border border-[#3a3b40] bg-[#25262a] px-3 py-1.5 text-xs text-white transition-colors hover:bg-[#2b2c31]">
                    清空搜索
                  </button>
                </div>
              ) : (
                <div className="flex w-full flex-col gap-3">
                  {filteredCards.map((card) => (
                    <div
                      key={card.id}
                      ref={(element) => {
                        cardElementRefs.current[card.id] = element
                      }}>
                      <WorkflowCardView
                        card={card}
                        onUpdate={(patch) => updateCard(card.id, patch)}
                        onDelete={() => deleteCard(card.id)}
                        onExecute={() => handleExecuteCard(card.id)}
                        onCancelQueryWait={(nodeId) =>
                          void handleCancelQueryWait(card.id, nodeId)
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {showImportModal && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 px-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl overflow-hidden rounded-2xl border border-[#34363a] bg-[#25262a]">
            <div className="flex items-start justify-between border-b border-[#34363a] bg-[#25262a] px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  导入工作流 JSON 配置
                </h2>
                <p className="mt-1 text-xs text-[#858588]">
                  支持直接粘贴 JSON，或选择本地 `.json`
                  文件。确认导入后会覆盖当前页面中的工作流内容，并写入本地存储键
                  `lxz_workflow_cards`。
                </p>
                <br />
                <p className="text-white">
                  <strong style={{ fontSize: "12px" }}>操作指引：</strong>
                  直接粘贴内容/选择JSON文件{" "}
                  <strong style={{ color: "#3b82f6" }}>{">"}</strong>{" "}
                  校验JSON内容{" "}
                  <strong style={{ color: "#3b82f6" }}>{">"}</strong>{" "}
                  确认导入并覆盖
                </p>
              </div>
              <button
                onClick={closeImportModal}
                className="rounded-md px-2 py-1 text-[#858588] transition hover:bg-[#303136] hover:text-white">
                ✕
              </button>
            </div>

            <div className="flex flex-col gap-4 px-5 py-4">
              <div className="rounded-xl border border-[#34363a] bg-[#181818] px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-lg border border-[#3a3b40] bg-[#25262a] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#2b2c31]">
                    选择 JSON 文件
                  </button>
                  <button
                    onClick={handleImportTextValidate}
                    className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-medium text-black transition hover:bg-cyan-400">
                    立即重新校验
                  </button>
                  <button
                    onClick={() => {
                      setImportText("")
                      setPendingImportCards(null)
                      setImportError("")
                      setImportSuccess("")
                      setIsImportValidating(false)
                      if (fileInputRef.current) fileInputRef.current.value = ""
                    }}
                    className="rounded-lg border border-[#3a3b40] bg-[#25262a] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#2b2c31]">
                    清空
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleImportFile}
                    className="hidden"
                  />
                </div>

                {pendingImportCards && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <div className="rounded-lg border border-[#34363a] bg-[#25262a] px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wide text-[#858588]">
                        工作流数量
                      </div>
                      <div className="mt-1 text-sm font-semibold text-white">
                        {pendingImportCards.length}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#34363a] bg-[#25262a] px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wide text-[#858588]">
                        可执行工作流
                      </div>
                      <div className="mt-1 text-sm font-semibold text-white">
                        {pendingImportCards.filter((card) => card.url).length}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[#34363a] bg-[#25262a] px-3 py-2">
                      <div className="text-[10px] uppercase tracking-wide text-[#858588]">
                        总节点数
                      </div>
                      <div className="mt-1 text-sm font-semibold text-white">
                        {pendingImportCards.reduce(
                          (total, card) => total + card.nodes.length,
                          0
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {importError && (
                  <div className="mt-3 rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    {importError}
                  </div>
                )}

                {importSuccess && !importError && (
                  <div className="mt-3 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                    {importSuccess}
                  </div>
                )}

                {!importText.trim() && (
                  <div className="mt-3 rounded-lg border border-[#34363a] bg-[#25262a] px-3 py-2 text-xs text-[#858588]">
                    粘贴 JSON 后会自动检测并校验内容。
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-white">
                    JSON 内容
                  </label>
                  <span className="text-[11px] text-[#858588]">
                    {isImportValidating
                      ? "正在自动校验..."
                      : "推荐直接粘贴 `localStorage.lxz_workflow_cards` 导出的数组内容"}
                  </span>
                </div>
                <textarea
                  value={importText}
                  onChange={(event) => {
                    setImportText(event.target.value)
                    setPendingImportCards(null)
                    setImportError("")
                    setImportSuccess("")
                  }}
                  placeholder='粘贴 JSON，例如: [{"id":"xxx","name":"工作流A","url":"https://...","nodes":[]}]'
                  className="min-h-[320px] w-full rounded-xl border border-[#3a3b40] bg-[#181818] px-4 py-3 font-mono text-xs leading-6 text-white outline-none transition placeholder:text-[#858588] focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400/20"
                />
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#34363a] bg-[#25262a] px-5 py-4">
              <p className="text-[11px] text-[#858588]">
                导入会保留 JSON 中的工作流结构，并自动补齐缺失字段为默认值。
              </p>
              <div className="flex items-center gap-2">
                <button
                  onClick={closeImportModal}
                  className="rounded-lg border border-[#3a3b40] bg-[#25262a] px-4 py-2 text-xs font-medium text-white transition hover:bg-[#2b2c31]">
                  取消
                </button>
                <button
                  onClick={applyImportedCards}
                  disabled={!pendingImportCards}
                  className={`rounded-lg px-4 py-2 text-xs font-medium transition ${
                    pendingImportCards
                      ? "bg-cyan-500 text-black hover:bg-cyan-400"
                      : "cursor-not-allowed bg-[#34363a] text-[#858588]"
                  }`}>
                  确认导入并覆盖
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
