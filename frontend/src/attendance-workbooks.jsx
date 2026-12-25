import { useState } from 'react';
import { useResource } from './use-resource';
import { classroomApi, useAction } from './classroom-api';
import { DataTable, State } from './ui';

const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const status = value => value.toLowerCase().replaceAll('_', ' ');

async function request(path, options) {
  const response = await fetch('/api/v1/' + path, { credentials: 'same-origin', ...options });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message || 'The attendance request could not be completed.');
  }
  return response;
}

async function download(path, filename, method = 'GET') {
  const response = await request(path, { method });
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AttendanceWorkbook({ path, refresh }) {
  const [preview, setPreview] = useState(null);
  const [notice, setNotice] = useState('');
  const [page, setPage] = useState(0);
  const historyPath = path + '/attendance-imports';
  const history = useResource(signal => classroomApi(historyPath, { signal }), [historyPath]);
  const action = useAction();
  function upload(event) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('workbook');
    setPreview(null);
    setNotice('');
    setPage(0);
    action.run(async () => {
      if (!file?.size || !file.name.toLowerCase().endsWith('.xlsx') || file.size > 2 * 1024 * 1024) {
        throw new Error('Choose an .xlsx workbook no larger than 2 MB.');
      }
      const response = await request(historyPath + '/preview', { method: 'POST', body: file, headers: { 'Content-Type': mime } });
      setPreview(await response.json());
    });
  }
  const rows = preview?.errors.length ? preview.errors : preview?.changes ?? [];
  const pageSize = 50;
  return <details className="panel subsection">
    <summary>Excel attendance and import history</summary>
    <p>Download the roster, edit attendance and staff remarks, then upload the workbook to review your changes.</p>
    <button className="button secondary" disabled={action.busy}
      onClick={() => action.run(() => download(path + '/attendance-template', 'classroom-attendance.xlsx', 'POST'))}>
      Download Excel template
    </button>
    <form className="stack subsection" onSubmit={upload}>
      <label>Attendance workbook <input type="file" name="workbook" accept=".xlsx" required /></label>
      <button className="button primary align-start" disabled={action.busy}>Preview import</button>
    </form>
    {action.error && <p role="alert">{action.error}</p>}
    {notice && <p role="status">{notice}</p>}
    {preview && <section className="subsection">
      <h4>Import preview</h4>
      <p>{preview.rowCount} rows · {preview.changes.length} changes · {preview.errors.length} errors</p>
      {preview.confirmedAt && <p>This workbook has already been imported.</p>}
      {preview.errors.length > 0 ? <>
        <DataTable rows={rows.slice(page * pageSize, (page + 1) * pageSize).map((row, index) => ({ ...row, id: index }))}
          columns={ [['Row', row => row.row ?? 'Workbook'], ['Error', row => row.message]] } />
        <button className="button secondary" disabled={action.busy}
          onClick={() => action.run(() => download(historyPath + '/' + preview.id + '/errors', 'classroom-attendance-errors.csv'))}>
          Download error report
        </button>
      </> : <DataTable rows={rows.slice(page * pageSize, (page + 1) * pageSize).map(row => ({ ...row, id: row.userId }))}
        columns={[
          ['Row', row => row.row], ['Learner', row => row.displayName],
          ['Previous status', row => status(row.previousStatus)], ['New status', row => status(row.status)],
          ['Previous remarks', row => row.previousRemarks || '—'], ['New remarks', row => row.remarks || '—'],
        ]} empty="This workbook contains no changes." />}
      {rows.length > pageSize && <div className="row">
        <button className="button secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous rows</button>
        <button className="button secondary" disabled={(page + 1) * pageSize >= rows.length} onClick={() => setPage(page + 1)}>Next rows</button>
      </div>}
      {preview.canConfirm && <button className="button primary" disabled={action.busy} onClick={() => action.run(async () => {
        const result = await classroomApi(historyPath + '/' + preview.id + '/confirm', { method: 'POST' });
        setPreview({ ...preview, canConfirm: false, confirmedAt: result.confirmedAt });
        setNotice('Imported attendance for ' + result.changed + ' learner(s).');
        history.reload();
        refresh();
      })}>Confirm attendance import</button>}
    </section>}
    <h4>Import history</h4>
    <State resource={history}>{data => <>
      <DataTable rows={data.rows} empty="No confirmed imports for this lecture and batch."
        columns={[
          ['Confirmed', row => new Date(row.confirmedAt).toLocaleString()], ['Operator', row => row.operator],
          ['Workbook rows', row => row.rowCount], ['Changed', row => row.changed],
        ]} />
      {data.truncated && <p>Showing the 50 most recent imports.</p>}
    </>}</State>
  </details>;
}

const shiftDate = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const metric = value => value == null ? '—' : value + '%';
const countColumns = [
  ['Present', row => row.present], ['Late', row => row.late], ['Absent', row => row.absent],
  ['Excused', row => row.excused], ['Unmarked', row => row.unmarked], ['Attendance', row => metric(row.percent)],
];

export function AttendanceTrends({ path, version, timezone }) {
  const [range, setRange] = useState(() => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date());
    const date = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const today = date.year + '-' + date.month + '-' + date.day;
    return { from: shiftDate(today, -29), through: today };
  });
  const to = shiftDate(range.through, 1);
  const query = new URLSearchParams({ from: range.from, to }).toString();
  const resource = useResource(signal => classroomApi(path + '?' + query, { signal }), [path, query, version]);
  return <section className="panel subsection">
    <h3>Attendance trends</h3>
    <form className="row" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setRange({ from: form.get('from'), through: form.get('through') });
    }}>
      <label>From <input type="date" name="from" required defaultValue={range.from} /></label>
      <label>Through <input type="date" name="through" required defaultValue={range.through} /></label>
      <button className="button secondary">Update trend</button>
    </form>
    <State resource={resource}>{data => <>
      <p>{data.name} · {data.timezone} · Overall attendance {metric(data.totals.percent)}</p>
      <p>Present and late count as attended. Excused, unmarked, and cancelled lectures are outside the percentage.</p>
      <DataTable rows={data.days.map(row => ({ ...row, id: row.date }))} columns={[
          ['Date', row => row.date], ...countColumns.slice(0, -1), ['Attendance', row => row.percent == null ? '—' :
            <span className="institution-activity-count"><meter min={0} max={100} value={row.percent}
              aria-label={row.date + ' attendance percent'} />{metric(row.percent)}</span>],
        ]}
        empty="No completed lectures in this date range." />
      <h4>Lecture breakdown</h4>
      <DataTable rows={data.lectures} columns={[
        ['Lecture', row => row.title], ['Date', row => row.date], ['Status', row => status(row.status)], ...countColumns,
      ]} empty="No completed or cancelled lectures in this date range." />
    </>}</State>
  </section>;
}
