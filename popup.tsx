import "./style.css"

const openWorkflowPage = () => {
  chrome.runtime.openOptionsPage(() => {
    if (chrome.runtime.lastError) {
      const optionsUrl = chrome.runtime.getURL("options.html")
      chrome.tabs.create({ url: optionsUrl })
    }
  })
}

function IndexPopup() {
  return (
    <div className="w-[320px] p-4 bg-white text-black">
      <div className="flex flex-col gap-2">
        <h1 className="text-sm font-semibold text-gray-800">工作流管理</h1>
        <p className="text-xs text-gray-400">点击进入完整配置与执行页面</p>
        <button
          onClick={openWorkflowPage}
          className="mt-1 px-3 py-2 rounded-lg bg-blue-500 text-white text-xs font-medium hover:bg-blue-600 transition-colors">
          打开工作流配置页
        </button>
      </div>
    </div>
  )
}

export default IndexPopup
