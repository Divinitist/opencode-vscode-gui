import React, { useState } from 'react';
import { EndpointDef, EndpointItem } from '../api/types';
import { EndpointList } from './components/EndpointList';
import { RequestPanel } from './components/RequestPanel';
import './App.css';

const ENDPOINTS: EndpointDef[] = [
  {
    category: '🔌 连接',
    endpoints: [
      { name: '健康检查', method: 'GET', path: '/global/health' },
    ],
  },
  {
    category: '📋 配置',
    endpoints: [
      { name: '获取配置', method: 'GET', path: '/config' },
      { name: '更新配置', method: 'PATCH', path: '/config', hasBody: true },
      { name: '获取 Providers', method: 'GET', path: '/config/providers' },
    ],
  },
  {
    category: '🤖 Agent',
    endpoints: [
      { name: '列示 Agents', method: 'GET', path: '/agent' },
    ],
  },
  {
    category: '📝 命令',
    endpoints: [
      { name: '列示命令', method: 'GET', path: '/command' },
    ],
  },
  {
    category: '💬 会话',
    endpoints: [
      { name: '列示会话', method: 'GET', path: '/session' },
      { name: '创建会话', method: 'POST', path: '/session', hasBody: true },
      { name: '获取会话', method: 'GET', path: '/session/:id', params: [{ name: 'id', required: true }] },
      { name: '更新会话', method: 'PATCH', path: '/session/:id', params: [{ name: 'id', required: true }], hasBody: true },
      { name: '删除会话', method: 'DELETE', path: '/session/:id', params: [{ name: 'id', required: true }] },
      { name: '获取子会话', method: 'GET', path: '/session/:id/children', params: [{ name: 'id', required: true }] },
      { name: '获取 Todo', method: 'GET', path: '/session/:id/todo', params: [{ name: 'id', required: true }] },
    ],
  },
  {
    category: '📨 消息',
    endpoints: [
      { name: '列示消息', method: 'GET', path: '/session/:id/message', params: [{ name: 'id', required: true }] },
      { name: '发送消息(异步)', method: 'POST', path: '/session/:id/prompt_async', params: [{ name: 'id', required: true }], hasBody: true },
      { name: '获取消息详情', method: 'GET', path: '/session/:id/message/:mid', params: [{ name: 'id', required: true }, { name: 'mid', required: true }] },
      { name: '执行命令', method: 'POST', path: '/session/:id/command', params: [{ name: 'id', required: true }], hasBody: true },
      { name: '执行 Shell', method: 'POST', path: '/session/:id/shell', params: [{ name: 'id', required: true }], hasBody: true },
    ],
  },
  {
    category: '📁 文件',
    endpoints: [
      { name: '列示目录', method: 'GET', path: '/file', params: [{ name: 'path', required: false, placeholder: './' }] },
      { name: '读取文件', method: 'GET', path: '/file/content', params: [{ name: 'path', required: true }] },
      { name: '搜索内容', method: 'GET', path: '/find', params: [{ name: 'pattern', required: true }] },
      { name: '搜索文件名', method: 'GET', path: '/find/file', params: [{ name: 'query', required: true }] },
      { name: '文件状态', method: 'GET', path: '/file/status' },
    ],
  },
  {
    category: '🔄 会话操作',
    endpoints: [
      { name: 'Fork 会话', method: 'POST', path: '/session/:id/fork', params: [{ name: 'id', required: true }], hasBody: true },
      { name: '中止会话', method: 'POST', path: '/session/:id/abort', params: [{ name: 'id', required: true }] },
      { name: '共享会话', method: 'POST', path: '/session/:id/share', params: [{ name: 'id', required: true }] },
      { name: '取消共享', method: 'DELETE', path: '/session/:id/share', params: [{ name: 'id', required: true }] },
      { name: '压缩会话', method: 'POST', path: '/session/:id/summarize', params: [{ name: 'id', required: true }] },
      { name: 'Revert 消息', method: 'POST', path: '/session/:id/revert', params: [{ name: 'id', required: true }] },
      { name: 'Unrevert', method: 'POST', path: '/session/:id/unrevert', params: [{ name: 'id', required: true }] },
      { name: '获取 Diff', method: 'GET', path: '/session/:id/diff', params: [{ name: 'id', required: true }] },
      { name: '初始化(AGENTS.md)', method: 'POST', path: '/session/:id/init', params: [{ name: 'id', required: true }] },
    ],
  },
  {
    category: '🔑 权限',
    endpoints: [
      { name: '响应权限', method: 'POST', path: '/session/:id/permissions/:pid', params: [{ name: 'id', required: true }, { name: 'pid', required: true }], hasBody: true },
    ],
  },
  {
    category: '🎛️ TUI 控制',
    endpoints: [
      { name: '追加 Prompt', method: 'POST', path: '/tui/append-prompt', hasBody: true },
      { name: '打开帮助', method: 'POST', path: '/tui/open-help' },
      { name: '打开会话列表', method: 'POST', path: '/tui/open-sessions' },
      { name: '打开主题', method: 'POST', path: '/tui/open-themes' },
      { name: '打开模型列表', method: 'POST', path: '/tui/open-models' },
      { name: '提交 Prompt', method: 'POST', path: '/tui/submit-prompt' },
      { name: '清除 Prompt', method: 'POST', path: '/tui/clear-prompt' },
      { name: '执行命令', method: 'POST', path: '/tui/execute-command', hasBody: true },
      { name: '显示提示', method: 'POST', path: '/tui/show-toast', hasBody: true },
    ],
  },
  {
    category: '⚙️ 其他',
    endpoints: [
      { name: 'Project 信息', method: 'GET', path: '/project' },
      { name: '当前路径', method: 'GET', path: '/path' },
      { name: 'VCS 信息', method: 'GET', path: '/vcs' },
      { name: 'MCP 服务状态', method: 'GET', path: '/mcp' },
      { name: 'SSE 事件流', method: 'GET', path: '/event', isSSE: true },
    ],
  },
];

export function App() {
  const [serverUrl, setServerUrl] = useState('http://localhost:4096');
  const [selectedEndpoint, setSelectedEndpoint] = useState<EndpointItem | null>(null);

  return (
    <div className="app">
      <div className="header">
        <h2>🔬 OpenCode API Tester</h2>
        <div className="url-row">
          <input
            className="vs-input url-input"
            type="text"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="http://localhost:4096"
          />
        </div>
      </div>

      <div className="main-layout">
        <EndpointList groups={ENDPOINTS} selected={selectedEndpoint} onSelect={setSelectedEndpoint} />
        {selectedEndpoint ? (
          <RequestPanel key={selectedEndpoint.method + selectedEndpoint.path} endpoint={selectedEndpoint} serverUrl={serverUrl} />
        ) : (
          <div className="empty-state">← 选择一个端点开始测试</div>
        )}
      </div>
    </div>
  );
}
