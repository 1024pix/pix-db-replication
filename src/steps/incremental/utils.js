function escapeSQLIdentifier(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

export {
  escapeSQLIdentifier,
};
