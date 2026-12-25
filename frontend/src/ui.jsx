import { BookOpen, CircleAlert, LoaderCircle } from 'lucide-react';

export function Header({ title, subtitle, action }) {
  return <div className="page-heading"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{action}</div>;
}

export function State({ resource, children }) {
  if (resource.pending) return <div className="status" role="status"><LoaderCircle className="spin" size={21} /> Loading…</div>;
  if (resource.error) return <div className="status" role="alert"><CircleAlert size={21} /><span>{resource.error.message}</span>
    {resource.error.status === 401 ? <a className="button primary" href="/sign-in">Sign in</a>
      : <button className="button secondary" onClick={resource.reload}>Try again</button>}</div>;
  return children(resource.data);
}

export function Empty({ children }) {
  return <div className="panel empty"><BookOpen size={27} /><p>{children}</p></div>;
}

export function DataTable({ columns, rows, empty = 'Nothing to show yet.' }) {
  if (!rows?.length) return <Empty>{empty}</Empty>;
  return <div className="table-wrap"><table><thead><tr>{columns.map(([label]) => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map((row, index) => <tr key={row.id || row.day || index}>{columns.map(([label, cell]) =>
      <td key={label}>{(typeof cell === 'function' ? cell(row) : row[cell]) ?? '—'}</td>)}</tr>)}</tbody></table></div>;
}
