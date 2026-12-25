import type { ArchitectureDocument, Component, Scope } from "@systemarch/domain";
import { scopePath } from "@systemarch/domain";
import { uniqueNames } from "./names.js";
import styles from "./projects.module.css";

export function ScopeBreadcrumb({ document, scopeId, enter }: {
  document: ArchitectureDocument; scopeId: string; enter: (id: string) => void;
}) {
  const path = scopePath(document, scopeId);
  return (
    <nav aria-label="Scope breadcrumb">
      <ol className={styles.breadcrumb}>
        {path.map((scope) => <li key={scope.id}>
          {scope.id === scopeId ? <span aria-current="location">{scope.name}</span> :
            <button type="button" onClick={() => enter(scope.id)}>{scope.name}</button>}
        </li>)}
      </ol>
    </nav>
  );
}

export function ScopeNavigator({ document, scopeId, selectedId, enter, select }: {
  document: ArchitectureDocument; scopeId: string; selectedId?: string;
  enter: (id: string) => void; select: (component: Component) => void;
}) {
  const { scopes, components, rootScopeId } = document.semantic;
  const root = scopes[rootScopeId];
  if (!root) return null;
  const byScope = new Map<string, Component[]>();
  const byOwner = new Map<string, Scope>();
  for (const component of Object.values(components)) {
    const siblings = byScope.get(component.scopeId);
    if (siblings) siblings.push(component);
    else byScope.set(component.scopeId, [component]);
  }
  for (const scope of Object.values(scopes)) {
    if (scope.ownerComponentId) byOwner.set(scope.ownerComponentId, scope);
  }

  function scopeItem(scope: Scope) {
    const members = byScope.get(scope.id) ?? [], names = uniqueNames(members);
    return <li key={scope.id}>
      <button type="button" aria-current={scopeId === scope.id ? "location" : undefined} onClick={() => enter(scope.id)}>
        {scope.name} <span className={styles.scopeTag}>Scope</span>
      </button>
      {members.length > 0 && <ul>
        {members.map((component) => {
          const child = byOwner.get(component.id);
          return <li key={component.id}>
            <button type="button" aria-pressed={selectedId === component.id} onClick={() => select(component)}>
              {names.get(component.id)}
            </button>
            {child && <ul>{scopeItem(child)}</ul>}
          </li>;
        })}
      </ul>}
    </li>;
  }

  return (
    <nav aria-label="Scope navigator">
      <h3>Navigator</h3>
      <ul className={styles.scopeTree}>{scopeItem(root)}</ul>
    </nav>
  );
}
