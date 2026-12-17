export function createAgendaStorage() {
  const maxFileMegabytes = 2;
  const maxFileBytes = maxFileMegabytes * 1024 * 1024;
  let database;
  let profileKey;
  let revision = 0;
  let writes = Promise.resolve();

  async function open(userId) {
    if (profileKey) throw new Error("O perfil da agenda já foi aberto.");
    const key = "account:" + userId;
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("hub-agenda-juridica", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("agenda");
      request.onsuccess = () => {
        database = request.result;
        database.onversionchange = () => database.close();
        const read = database.transaction("agenda").objectStore("agenda").get(key);
        read.onsuccess = () => {
          profileKey = key;
          revision = read.result?.revision ?? 0;
          resolve(read.result?.state);
        };
        read.onerror = () => reject(read.error);
      };
      request.onerror = () => reject(request.error);
    });
  }

  function save(state) {
    const snapshot = structuredClone(state);
    const write = writes.then(() => new Promise((resolve, reject) => {
      const transaction = database.transaction("agenda", "readwrite");
      const store = transaction.objectStore("agenda");
      let conflict = false;
      const read = store.get(profileKey);
      read.onsuccess = () => {
        if ((read.result?.revision ?? 0) !== revision) {
          conflict = true;
          transaction.abort();
          return;
        }
        store.put({ revision: revision + 1, state: snapshot }, profileKey);
      };
      transaction.oncomplete = () => {
        revision += 1;
        resolve();
      };
      transaction.onabort = () => reject(new Error(conflict
        ? "Outra aba alterou a agenda. Recarregue esta página antes de salvar novamente."
        : "Não foi possível salvar neste navegador. Verifique o espaço disponível."));
    }));
    writes = write.catch(() => {});
    return write;
  }

  function encode(file) {
    if (file.size > maxFileBytes) {
      return Promise.reject(new Error(file.name + " excede o limite de " + maxFileMegabytes + " MB por arquivo."));
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({
        name: file.name,
        mime: file.type || "application/octet-stream",
        base64: String(reader.result).split(",", 2)[1],
      });
      reader.onerror = () => reject(new Error("Não foi possível ler " + file.name + "."));
      reader.readAsDataURL(file);
    });
  }

  function download(attachment) {
    const bytes = Uint8Array.from(atob(attachment.base64), char => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: attachment.mime }));
    const link = document.createElement("a");
    link.href = url;
    link.download = attachment.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return { open, save, encode, download, maxFileMegabytes, close: () => { void writes.then(() => database?.close()); } };
}
