import pdfMake from 'pdfmake/build/pdfmake.js'
import fonts from 'pdfmake/build/vfs_fonts.js'
import { api } from './api.js'

pdfMake.vfs = fonts.pdfMake?.vfs || fonts
const amount = n => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const heading = text => ({ text, fontSize: 13, bold: true, margin: [0, 14, 0, 5] })

export function documentFor(account, events) {
  const f = account.features
  const review = account.case
  const timeline = events.map(e => [e.timestamp.replace('T',' '), e.txn_id, e.source, e.target, amount(e.amount)])
  return {
    pageSize: 'A4', pageMargins: [40, 54, 40, 54],
    defaultStyle: { fontSize: 10, color: '#0F172A', lineHeight: 1.2 },
    header: { text: 'KycTrace     /     TEAM SHOLEY                                         FZ-2     /     INVESTIGATOR BRIEF', margin: [40, 24], fontSize: 9, color: '#64748B' },
    footer: (page,total) => ({ columns: [
      { text: account.disclaimer, width: '*' }, { text: page + ' / ' + total, alignment: 'right', width: 60 },
    ], margin:[40,15], fontSize: 8, color: '#64748B' }),
    content: [
      { text: account.account_id, fontSize: 22, bold: true },
      { text: account.filename + '   ·   ' + new Date().toISOString(), fontSize: 9, color: '#64748B' },
      { text: account.disclaimer, bold:true, margin:[0,12,0,10] },
      { table: { widths:['*','*','*','*'], body: [
        ['Severity','Overall / 100','Rules','Anomaly model'],
        [account.severity,String(account.risk_score),amount(account.rule_score),account.ml_score == null ? 'N/A' : amount(account.ml_score)],
        ['Total in','Total out','Pass-through','Rapid hops'],
        [amount(account.total_in),amount(account.total_out),amount(f.pass_through_ratio*100)+'%',String(f.rapid_hop_count)],
      ] }, layout: 'lightHorizontalLines' },
      heading('Review status and saved notes'),
      review ? review.status + '   ·   ' + review.updated + '\n' + review.notes : 'No case saved.',
      heading('Signals and context'),
      { ul: [...new Set([...account.protective_reasons,...account.reasons])] },
      heading('Connections'),
      'Shared devices · ' + (f.shared_device_ids.join(', ') || 'None recorded'),
      'Shared beneficiaries · ' + (account.shared_beneficiaries.join(', ') || 'None recorded'),
      'Counterparties · ' + (account.counterparties.join(', ') || 'None recorded'),
      heading('Human review'),
      'Verify account roles, payment purpose, shared access and timing against source records. Document alternative explanations before escalation.',
      heading('Two-hop transfer history · UTC'),
      'Includes neighboring transactions. Sequence alone cannot establish that the same funds moved.',
      { margin:[0,7,0,0], fontSize:8, table:{ headerRows:1, widths:[96,98,'*','*',68],
        body:[['Time','Transaction','Source','Destination','Amount'],...timeline] }, layout:'lightHorizontalLines' },
    ],
  }
}

export async function exportPdf(id) {
  const [account, events] = await Promise.all([api.detail(id), api.replay(id)])
  pdfMake.createPdf(documentFor(account, events)).download('kyctrace-' + id + '.pdf')
}
