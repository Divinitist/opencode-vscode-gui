export interface EndpointDef {
  category: string;
  endpoints: EndpointItem[];
}

export interface EndpointItem {
  name: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';
  path: string;
  hasBody?: boolean;
  params?: { name: string; required: boolean; placeholder?: string }[];
  isSSE?: boolean;
}

export interface ApiResult {
  status: number;
  statusText: string;
  data: unknown;
  duration: number;
}

export interface MessageToExtension {
  type: 'apiRequest';
  requestId: string;
  serverUrl: string;
  method: string;
  path: string;
  body?: unknown;
  params?: Record<string, string>;
}

export interface MessageToWebview {
  type: 'apiResponse';
  requestId: string;
  status: number;
  statusText: string;
  data: unknown;
  duration: number;
}
