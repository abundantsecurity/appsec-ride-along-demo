// Monthly invoice export for finance.
const { exec } = require('child_process');

function exportInvoices(req, res) {
  exec('zip -r /tmp/export.zip invoices/' + req.query.month, (error) => {
    if (error) return res.status(500).send('export failed');
    return res.download('/tmp/export.zip');
  });
}

module.exports = { exportInvoices };
