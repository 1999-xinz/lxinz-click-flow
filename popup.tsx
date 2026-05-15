import "./style.css"

import { WorkflowManager } from "./workflow-manager"

const MANAGER_VIEW_QUERY = "view=manager"

const openWorkflowPage = () => {
  const managerUrl = chrome.runtime.getURL(`popup.html?${MANAGER_VIEW_QUERY}`)
  chrome.tabs.create({ url: managerUrl })
}

function IndexPopup() {
  const isManagerView =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("view") === "manager"

  if (isManagerView) {
    return <WorkflowManager />
  }

  return (
    <div className="w-[320px] bg-[#181818] p-4 text-white">
      <div className="flex flex-col gap-2 rounded-xl border border-[#34363a] bg-[#25262a] p-3">
        <h1 className="text-sm font-semibold text-white">工作流管理</h1>
        <p className="text-xs text-[#858588]">点击进入完整配置与执行页面</p>
        <button
          onClick={openWorkflowPage}
          className="mt-1 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-medium text-black transition-colors hover:bg-cyan-400">
          打开工作流配置页
        </button>
      </div>
    </div>
  )
}

export default IndexPopup
