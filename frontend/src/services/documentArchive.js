const DATABASE_NAME = 'medscribe_document_archive';
const DATABASE_VERSION = 1;
const DOCUMENT_STORE = 'documents';

const openArchive = () => new Promise((resolve, reject) => {
  if (!globalThis.indexedDB) {
    reject(new Error('This browser does not support local document storage.'));
    return;
  }

  const request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
  request.onupgradeneeded = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains(DOCUMENT_STORE)) {
      database.createObjectStore(DOCUMENT_STORE, { keyPath: 'id' });
    }
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error || new Error('Could not open the local document archive.'));
});

const waitForTransaction = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = resolve;
  transaction.onerror = () => reject(transaction.error || new Error('Could not save the document.'));
  transaction.onabort = () => reject(transaction.error || new Error('Document storage was interrupted.'));
});

export const savePatientDocument = async (id, file) => {
  if (!id || !file) throw new Error('A document ID and file are required.');

  const database = await openArchive();
  try {
    const transaction = database.transaction(DOCUMENT_STORE, 'readwrite');
    transaction.objectStore(DOCUMENT_STORE).put({
      id: String(id),
      name: file.name,
      type: file.type,
      blob: file,
    });
    await waitForTransaction(transaction);
  } finally {
    database.close();
  }
};

export const getPatientDocument = async (id) => {
  if (!id) return null;

  const database = await openArchive();
  try {
    const transaction = database.transaction(DOCUMENT_STORE, 'readonly');
    const completion = waitForTransaction(transaction);
    const request = transaction.objectStore(DOCUMENT_STORE).get(String(id));
    const [record] = await Promise.all([
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('Could not read the local document.'));
      }),
      completion,
    ]);
    return record;
  } finally {
    database.close();
  }
};
