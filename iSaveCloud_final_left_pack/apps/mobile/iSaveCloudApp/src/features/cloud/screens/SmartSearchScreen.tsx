import React, { useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { mobileApi } from '../../../services/api/client';

export default function SmartSearchScreen() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);

  async function search() {
    const res = await mobileApi.get(`/ai/search?q=${encodeURIComponent(query)}`);
    setResults(res.data);
  }

  return (
    <View style={{ flex: 1, padding: 20, gap: 16 }}>
      <Text style={{ fontSize: 28, fontWeight: '800' }}>Smart Search</Text>
      <TextInput
        placeholder="Search cloud files..."
        value={query}
        onChangeText={setQuery}
        style={{ borderWidth: 1, borderRadius: 14, padding: 14 }}
      />
      <Pressable onPress={search} style={{ backgroundColor: '#111827', padding: 14, borderRadius: 14 }}>
        <Text style={{ color: 'white', textAlign: 'center', fontWeight: '700' }}>Search</Text>
      </Pressable>
      <FlatList
        data={results}
        keyExtractor={(item) => item.fileId}
        renderItem={({ item }) => (
          <View style={{ padding: 16, borderWidth: 1, borderRadius: 16, marginBottom: 12 }}>
            <Text style={{ fontWeight: '800' }}>{item.fileId}</Text>
            <Text>{item.summary}</Text>
            <Text>{item.tags?.join(', ')}</Text>
          </View>
        )}
      />
    </View>
  );
}
