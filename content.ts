import type { PlasmoCSConfig } from "plasmo"

export const config: PlasmoCSConfig = {
  matches: ["<all_urls>"],
  all_frames: false
}

// ----------------------工具函数---------------------------
/**
 * 查询一个或多个元素，直到找到或超时
 */
type ElementQueryResult = {
  selector: string
  selectorType: SelectorType
  found: boolean
  element: HTMLElement | null
}

type SelectorType = "css" | "xpath"

type ElementLocator = {
  selector: string
  selectorType?: SelectorType
}

const getScrollRoot = (): HTMLElement =>
  document.scrollingElement as HTMLElement

const autoScrollPageStep = () => {
  const root = getScrollRoot()
  const viewportHeight = window.innerHeight || 800
  const maxScrollTop = Math.max(0, root.scrollHeight - viewportHeight)

  if (maxScrollTop <= 0) return

  const nextScrollTop = Math.min(
    root.scrollTop + Math.max(240, viewportHeight * 0.75),
    maxScrollTop
  )

  if (nextScrollTop === root.scrollTop) {
    root.scrollTo({ top: 0, behavior: "auto" })
    return
  }

  root.scrollTo({ top: nextScrollTop, behavior: "auto" })
}
const safeQuerySelector = (selector: string): HTMLElement | null => {
  try {
    return document.querySelector<HTMLElement>(selector)
  } catch (error) {
    const trimmedSelector = selector.trim()

    if (trimmedSelector.startsWith("#")) {
      let splitIndex = trimmedSelector.length
      let escaped = false

      for (let i = 1; i < trimmedSelector.length; i++) {
        const char = trimmedSelector[i]

        if (escaped) {
          escaped = false
          continue
        }

        if (char === "\\") {
          escaped = true
          continue
        }

        if (char === " " || char === ">" || char === "+" || char === "~") {
          splitIndex = i
          break
        }
      }

      const headSelector = trimmedSelector.slice(1, splitIndex)
      const tailSelector = trimmedSelector.slice(splitIndex).trimStart()
      const rawId = headSelector.replace(/\\(.)/g, "$1")
      const root = rawId ? document.getElementById(rawId) : null

      if (root) {
        if (!tailSelector) {
          return root
        }

        const relativeSelector = /^[>+~]/.test(tailSelector)
          ? `:scope ${tailSelector}`
          : tailSelector

        try {
          return root.querySelector<HTMLElement>(relativeSelector)
        } catch {
          // ignore fallback errors and return null below
        }
      }
    }

    console.error(`Invalid selector: ${selector}`, error)
    return null
  }
}

const safeQueryXPath = (xpath: string): HTMLElement | null => {
  try {
    const result = document.evaluate(
      xpath,
      document,
      null,
      XPathResult.FIRST_ORDERED_NODE_TYPE,
      null
    )
    const node = result.singleNodeValue
    return node instanceof HTMLElement ? node : null
  } catch (error) {
    console.error(`Invalid XPath: ${xpath}`, error)
    return null
  }
}

const queryElement = (
  selector: string,
  selectorType: SelectorType = "css"
): HTMLElement | null => {
  return selectorType === "xpath"
    ? safeQueryXPath(selector)
    : safeQuerySelector(selector)
}

const queryElements = (
  locators: ElementLocator[],
  timeout = 10000
): Promise<ElementQueryResult[]> => {
  return new Promise((resolve) => {
    const results: ElementQueryResult[] = locators.map(
      ({ selector, selectorType }) => {
        const targetType: SelectorType = selectorType ?? "css"
        const element = queryElement(selector, targetType)
        return {
          selector,
          selectorType: targetType,
          found: Boolean(element),
          element: element ?? null
        }
      }
    )

    const pendingIndexes = new Set<number>()
    results.forEach((result, index) => {
      if (!result.found) pendingIndexes.add(index)
    })

    if (pendingIndexes.size === 0) {
      resolve(results)
      return
    }

    let finished = false
    let timeoutId = 0
    let intervalId = 0

    const attemptQuery = (observer: MutationObserver) => {
      pendingIndexes.forEach((index) => {
        const selector = results[index].selector
        const selectorType = results[index].selectorType
        const element = queryElement(selector, selectorType)
        if (!element) return

        results[index] = {
          selector,
          selectorType,
          found: true,
          element
        }
        pendingIndexes.delete(index)
      })

      if (pendingIndexes.size === 0) {
        finalize(observer)
      }
    }

    const finalize = (observer: MutationObserver) => {
      if (finished) return
      finished = true
      observer.disconnect()
      window.clearTimeout(timeoutId)
      window.clearInterval(intervalId)
      resolve(results)
    }

    const observer = new MutationObserver(() => {
      attemptQuery(observer)
    })

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true
    })

    intervalId = window.setInterval(() => {
      attemptQuery(observer)
      if (pendingIndexes.size > 0) {
        autoScrollPageStep()
      }
    }, 300)

    timeoutId = window.setTimeout(() => {
      finalize(observer)
    }, timeout)
  })
}

/**
 * 点击某个元素，并取保证点击事件被正确触发
 */
type ClickResult = {
  clicked: boolean
  element: HTMLElement | null
  reason?: string
}
const isElementDisabled = (element: HTMLElement): boolean => {
  if (element instanceof HTMLButtonElement) return element.disabled
  if (element instanceof HTMLInputElement) return element.disabled
  if (element instanceof HTMLSelectElement) return element.disabled
  if (element instanceof HTMLTextAreaElement) return element.disabled
  return element.getAttribute("aria-disabled") === "true"
}
const clickElement = async (element: HTMLElement): Promise<ClickResult> => {
  if (!element) {
    return {
      clicked: false,
      element: null,
      reason: "Element is null"
    }
  }

  if (!element.isConnected) {
    return {
      clicked: false,
      element,
      reason: "Element is detached from document"
    }
  }

  if (isElementDisabled(element)) {
    return {
      clicked: false,
      element,
      reason: "Element is disabled"
    }
  }

  element.scrollIntoView({
    behavior: "auto",
    block: "center",
    inline: "center"
  })
  element.focus({ preventScroll: true })

  const baseEventInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    button: 0
  }

  element.dispatchEvent(new MouseEvent("mousedown", baseEventInit))
  element.dispatchEvent(new MouseEvent("mouseup", baseEventInit))
  element.click()

  return {
    clicked: true,
    element
  }
}
const clickElementBySelector = async (
  selector: string,
  timeout = 10000,
  selectorType: SelectorType = "css"
): Promise<ClickResult> => {
  const visibleResult = await waitForVisibleElementBySelector(
    selector,
    timeout,
    selectorType
  )

  if (!visibleResult.visible || !visibleResult.element) {
    return {
      clicked: false,
      element: null,
      reason: visibleResult.reason ?? `Element not visible: ${selector}`
    }
  }

  return clickElement(visibleResult.element)
}

/**
 * 传入元素或选择器，获取元素文本内容，并支持文本匹配判断
 */
type ElementTarget =
  | string
  | HTMLElement
  | null
  | { selector: string; selectorType?: SelectorType }

type ElementTextResult = {
  exists: boolean
  element: HTMLElement | null
  text: string
  matched?: boolean
  reason?: string
}

type ElementTextMatchOptions = {
  // 是否精确匹配
  exact?: boolean
  // 是否自动去除文本首尾空白
  trim?: boolean
  // 是否区分大小写，默认区分
  caseSensitive?: boolean
}

const resolveElementTarget = (target: ElementTarget): HTMLElement | null => {
  if (!target) return null
  if (typeof target === "string") return safeQuerySelector(target)
  if (!(target instanceof HTMLElement)) {
    return queryElement(target.selector, target.selectorType ?? "css")
  }
  return target
}

const normalizeText = (
  text: string,
  options?: Pick<ElementTextMatchOptions, "trim" | "caseSensitive">
): string => {
  const shouldTrim = options?.trim ?? true
  const caseSensitive = options?.caseSensitive ?? true

  let normalized = shouldTrim ? text.trim() : text
  if (!caseSensitive) {
    normalized = normalized.toLowerCase()
  }

  return normalized
}

const getElementText = (target: ElementTarget): ElementTextResult => {
  const element = resolveElementTarget(target)

  if (!element) {
    return {
      exists: false,
      element: null,
      text: "",
      reason: "Element not found"
    }
  }

  return {
    exists: true,
    element,
    text: element.textContent ?? ""
  }
}

const isElementTextMatched = (
  target: ElementTarget,
  expectedText: string,
  options?: ElementTextMatchOptions
): ElementTextResult => {
  const result = getElementText(target)

  if (!result.element) {
    return {
      ...result,
      matched: false
    }
  }

  const actualText = normalizeText(result.text, options)
  const expected = normalizeText(expectedText, options)
  const exact = options?.exact ?? false

  return {
    ...result,
    matched: exact ? actualText === expected : actualText.includes(expected)
  }
}

type ElementAttributeMatchOptions = {
  exact?: boolean
  trim?: boolean
  caseSensitive?: boolean
}

type ElementAttributeResult = {
  exists: boolean
  element: HTMLElement | null
  attributeName: string
  value: string
  matched?: boolean
  reason?: string
}

const getElementAttributeValue = (
  target: ElementTarget,
  attributeName: string
): ElementAttributeResult => {
  const element = resolveElementTarget(target)

  if (!element) {
    return {
      exists: false,
      element: null,
      attributeName,
      value: "",
      reason: "Element not found"
    }
  }

  return {
    exists: true,
    element,
    attributeName,
    value: element.getAttribute(attributeName) ?? ""
  }
}

const isElementAttributeMatched = (
  target: ElementTarget,
  attributeName: string,
  expectedValue: string,
  options?: ElementAttributeMatchOptions
): ElementAttributeResult => {
  const result = getElementAttributeValue(target, attributeName)

  if (!result.element) {
    return {
      ...result,
      matched: false
    }
  }

  const actual = normalizeText(result.value, options)
  const expected = normalizeText(expectedValue, options)
  const exact = options?.exact ?? false

  return {
    ...result,
    matched: exact ? actual === expected : actual.includes(expected)
  }
}

const waitForElementAttributeMatched = (
  target: ElementTarget,
  attributeName: string,
  expectedValue: string,
  options?: ElementAttributeMatchOptions,
  timeout = 10000
): Promise<ElementAttributeResult> => {
  return new Promise((resolve) => {
    const initial = isElementAttributeMatched(
      target,
      attributeName,
      expectedValue,
      options
    )
    if (initial.matched) {
      resolve(initial)
      return
    }

    let finished = false
    let timeoutId = 0
    let intervalId = 0
    let latestResult = initial

    const attemptMatch = (observer: MutationObserver) => {
      latestResult = isElementAttributeMatched(
        target,
        attributeName,
        expectedValue,
        options
      )
      if (!latestResult.matched) {
        autoScrollPageStep()
        return
      }
      finalize(observer)
    }

    const finalize = (observer: MutationObserver) => {
      if (finished) return
      finished = true
      observer.disconnect()
      window.clearTimeout(timeoutId)
      window.clearInterval(intervalId)
      resolve(latestResult)
    }

    const observer = new MutationObserver(() => {
      attemptMatch(observer)
    })

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true
    })

    intervalId = window.setInterval(() => {
      attemptMatch(observer)
    }, 300)

    timeoutId = window.setTimeout(() => {
      latestResult = isElementAttributeMatched(
        target,
        attributeName,
        expectedValue,
        options
      )
      finalize(observer)
    }, timeout)
  })
}

const waitForElementTextMatched = (
  target: ElementTarget,
  expectedText: string,
  options?: ElementTextMatchOptions,
  timeout = 10000
): Promise<ElementTextResult> => {
  return new Promise((resolve) => {
    const initial = isElementTextMatched(target, expectedText, options)
    if (initial.matched) {
      resolve(initial)
      return
    }

    let finished = false
    let timeoutId = 0
    let intervalId = 0
    let latestResult = initial

    const attemptMatch = (observer: MutationObserver) => {
      latestResult = isElementTextMatched(target, expectedText, options)
      if (!latestResult.matched) {
        autoScrollPageStep()
        return
      }
      finalize(observer)
    }

    const finalize = (observer: MutationObserver) => {
      if (finished) return
      finished = true
      observer.disconnect()
      window.clearTimeout(timeoutId)
      window.clearInterval(intervalId)
      resolve(latestResult)
    }

    const observer = new MutationObserver(() => {
      attemptMatch(observer)
    })

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true
    })

    intervalId = window.setInterval(() => {
      attemptMatch(observer)
    }, 300)

    timeoutId = window.setTimeout(() => {
      latestResult = isElementTextMatched(target, expectedText, options)
      finalize(observer)
    }, timeout)
  })
}

/**
 * 判断某个元素是否存在且可见
 */
type ElementVisibilityResult = {
  exists: boolean
  visible: boolean
  element: HTMLElement | null
  reason?: string
}

const isElementVisible = (
  element: HTMLElement | null
): ElementVisibilityResult => {
  if (!element) {
    return {
      exists: false,
      visible: false,
      element: null,
      reason: "Element is null"
    }
  }

  if (!element.isConnected) {
    return {
      exists: true,
      visible: false,
      element,
      reason: "Element is detached from document"
    }
  }

  const style = window.getComputedStyle(element)
  if (style.display === "none") {
    return { exists: true, visible: false, element, reason: "display is none" }
  }
  if (style.visibility === "hidden") {
    return {
      exists: true,
      visible: false,
      element,
      reason: "visibility is hidden"
    }
  }
  if (style.opacity === "0") {
    return { exists: true, visible: false, element, reason: "opacity is 0" }
  }

  const rect = element.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) {
    return {
      exists: true,
      visible: false,
      element,
      reason: "Element has no size (width/height is 0)"
    }
  }

  return { exists: true, visible: true, element }
}

const waitForVisibleElement = (
  element: HTMLElement | null,
  timeout = 10000
): Promise<ElementVisibilityResult> => {
  return new Promise((resolve) => {
    const initial = isElementVisible(element)
    if (initial.visible) {
      resolve(initial)
      return
    }

    let finished = false
    let timeoutId = 0
    let intervalId = 0
    let latestResult = initial

    const attemptVisible = (observer: MutationObserver) => {
      latestResult = isElementVisible(element)
      if (!latestResult.visible) {
        autoScrollPageStep()
        return
      }
      finalize(observer)
    }

    const finalize = (observer: MutationObserver) => {
      if (finished) return
      finished = true
      observer.disconnect()
      window.clearTimeout(timeoutId)
      window.clearInterval(intervalId)
      resolve(latestResult)
    }

    const observer = new MutationObserver(() => {
      attemptVisible(observer)
    })

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: false
    })

    intervalId = window.setInterval(() => {
      attemptVisible(observer)
    }, 300)

    timeoutId = window.setTimeout(() => {
      latestResult = isElementVisible(element)
      finalize(observer)
    }, timeout)
  })
}

const isElementVisibleBySelector = (
  selector: string,
  selectorType: SelectorType = "css"
): ElementVisibilityResult => {
  const element = queryElement(selector, selectorType)
  return isElementVisible(element)
}

const waitForVisibleElementBySelector = (
  selector: string,
  timeout = 10000,
  selectorType: SelectorType = "css"
): Promise<ElementVisibilityResult> => {
  return new Promise((resolve) => {
    const initial = isElementVisibleBySelector(selector, selectorType)
    if (initial.visible) {
      resolve(initial)
      return
    }

    let finished = false
    let timeoutId = 0
    let intervalId = 0
    let latestResult = initial

    const attemptVisible = async (observer: MutationObserver) => {
      const currentElement = queryElement(selector, selectorType)
      latestResult = await waitForVisibleElement(currentElement, 0)
      if (!latestResult.visible) {
        autoScrollPageStep()
        return
      }
      finalize(observer)
    }

    const finalize = (observer: MutationObserver) => {
      if (finished) return
      finished = true
      observer.disconnect()
      window.clearTimeout(timeoutId)
      window.clearInterval(intervalId)
      resolve(latestResult)
    }

    const observer = new MutationObserver(async () => {
      await attemptVisible(observer)
    })

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: false
    })

    intervalId = window.setInterval(() => {
      void attemptVisible(observer)
    }, 300)

    timeoutId = window.setTimeout(async () => {
      const currentElement = queryElement(selector, selectorType)
      latestResult = await waitForVisibleElement(currentElement, 0)
      finalize(observer)
    }, timeout)
  })
}

// ----------------------------------------------------------

// ----------------------测试执行区域---------------------------
// ----------------------消息处理（popup 通信）---------------------------

type ExecuteActionMessage = {
  type: "EXECUTE_ACTION"
  waitSelector: string
  waitSelectorType?: SelectorType
  clickSelector: string
  clickSelectorType?: SelectorType
  timeout?: number
}

type ExecuteQueryMessage = {
  type: "EXECUTE_QUERY"
  requestId: string
  selector: string
  selectorType?: SelectorType
  checkType: "text" | "attribute"
  expectedValue: string
  attributeName?: string
  exact?: boolean
}

type CancelQueryMessage = {
  type: "CANCEL_QUERY_WAIT"
  requestId: string
}

type IncomingMessage =
  | ExecuteActionMessage
  | ExecuteQueryMessage
  | CancelQueryMessage

type PendingQueryWait = {
  cancel: () => void
}

const pendingQueryWaits = new Map<string, PendingQueryWait>()

const waitForQueryMatch = (
  message: ExecuteQueryMessage
): Promise<{
  matched: boolean
  actualValue?: string
  reason?: string
  skipped?: boolean
}> => {
  const {
    requestId,
    selector,
    selectorType = "css",
    checkType,
    expectedValue,
    attributeName,
    exact = false
  } = message

  return new Promise((resolve) => {
    let finished = false

    const finish = (result: {
      matched: boolean
      actualValue?: string
      reason?: string
      skipped?: boolean
    }) => {
      if (finished) return
      finished = true
      const pending = pendingQueryWaits.get(requestId)
      pending?.cancel()
      pendingQueryWaits.delete(requestId)
      resolve(result)
    }

    const observer = new MutationObserver(() => {
      attemptMatch()
    })

    const intervalId = window.setInterval(() => {
      attemptMatch()
      autoScrollPageStep()
    }, 300)

    const cleanup = () => {
      observer.disconnect()
      window.clearInterval(intervalId)
    }

    pendingQueryWaits.set(requestId, {
      cancel: () => {
        cleanup()
        finish({
          matched: true,
          skipped: true,
          reason: "已取消等待，跳过当前查询节点"
        })
      }
    })

    const attemptMatch = () => {
      if (checkType === "text") {
        const result = isElementTextMatched(
          { selector, selectorType },
          expectedValue,
          { exact, trim: true }
        )

        if (!result.matched) return

        cleanup()
        finish({
          matched: true,
          actualValue: result.text,
          reason: result.reason
        })
        return
      }

      const attrName = attributeName ?? ""
      const result = isElementAttributeMatched(
        { selector, selectorType },
        attrName,
        expectedValue,
        { exact, trim: true }
      )

      if (!result.matched) return

      cleanup()
      finish({
        matched: true,
        actualValue: result.value,
        reason: result.reason
      })
    }

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true
    })

    attemptMatch()
  })
}

chrome.runtime.onMessage.addListener(
  (message: IncomingMessage, _sender, sendResponse) => {
    if (message.type === "EXECUTE_ACTION") {
      const {
        waitSelector,
        waitSelectorType = "css",
        clickSelector,
        clickSelectorType = "css",
        timeout = 10000
      } = message
      ;(async () => {
        const targetWaitSelector = waitSelector || clickSelector
        const targetWaitSelectorType = waitSelector
          ? waitSelectorType
          : clickSelectorType

        // Wait for the wait element to become visible
        const waitResult = await waitForVisibleElementBySelector(
          targetWaitSelector,
          timeout,
          targetWaitSelectorType
        )
        if (!waitResult.visible) {
          sendResponse({
            clicked: false,
            reason: waitResult.reason ?? `等待元素未出现: ${targetWaitSelector}`
          })
          return
        }
        // Then click the click element
        const clickResult = await clickElementBySelector(
          clickSelector,
          timeout,
          clickSelectorType
        )
        sendResponse({
          clicked: clickResult.clicked,
          reason:
            clickResult.reason ??
            (clickResult.clicked ? "点击成功" : "点击失败")
        })
      })()
      return true // keep message channel open for async response
    }

    if (message.type === "CANCEL_QUERY_WAIT") {
      const pending = pendingQueryWaits.get(message.requestId)

      if (!pending) {
        sendResponse({ cancelled: false, reason: "未找到等待中的查询节点" })
        return false
      }

      pending.cancel()
      sendResponse({ cancelled: true })
      return false
    }

    if (message.type === "EXECUTE_QUERY") {
      ;(async () => {
        const result = await waitForQueryMatch(message)
        sendResponse(result)
      })()
      return true
    }
  }
)

// ----------------------------------------------------------
