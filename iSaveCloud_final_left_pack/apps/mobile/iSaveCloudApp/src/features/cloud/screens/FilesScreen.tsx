import React, { useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { getDownloadUrl, listFiles } from "../cloud.service";

export default function FilesScreen() {
  const [files, setFiles] = useState<any[]>([]);

  useEffect(() => {
    listFiles().then(setFiles).catch(() => setFiles([]));
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Files / Cloud Drive</Text>
      <FlatList
        data={files}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.meta}>{item.mimeType} · {item.status}</Text>
            <Pressable onPress={() => getDownloadUrl(item.id)} style={styles.button}>
              <Text style={styles.buttonText}>Get Download Link</Text>
            </Pressable>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: "#f8fafc" },
  title: { fontSize: 28, fontWeight: "800", marginBottom: 20 },
  card: { backgroundColor: "white", borderRadius: 18, padding: 16, marginBottom: 12 },
  name: { fontSize: 16, fontWeight: "700" },
  meta: { color: "#64748b", marginTop: 4 },
  button: { marginTop: 10, backgroundColor: "#0f172a", borderRadius: 12, padding: 12 },
  buttonText: { color: "white", textAlign: "center", fontWeight: "700" }
});
