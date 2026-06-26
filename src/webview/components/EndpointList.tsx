import React from 'react';
import { EndpointDef, EndpointItem } from '../../api/types';

interface Props {
  groups: EndpointDef[];
  selected: EndpointItem | null;
  onSelect: (ep: EndpointItem) => void;
}

export function EndpointList({ groups, selected, onSelect }: Props) {
  return (
    <div className="endpoint-list">
      {groups.map((group) => (
        <div key={group.category} className="endpoint-group">
          <div className="endpoint-group-title">{group.category}</div>
          {group.endpoints.map((ep) => (
            <div
              key={ep.method + ep.path}
              className={`endpoint-item ${selected === ep ? 'active' : ''}`}
              onClick={() => onSelect(ep)}
            >
              <span className={`method-badge method-${ep.method.toLowerCase()}`}>{ep.method}</span>
              <span className="endpoint-name">{ep.name}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
