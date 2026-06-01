import { SafeAreaView, ScrollView, StyleSheet, Text } from "react-native";
export function Screen({title,children}:{title:string;children:React.ReactNode}){return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.wrap}><Text style={styles.title}>{title}</Text>{children}</ScrollView></SafeAreaView>}
const styles=StyleSheet.create({safe:{flex:1,backgroundColor:"#f8fafc"},wrap:{padding:18,gap:14},title:{fontSize:28,fontWeight:"900",color:"#0f172a"}});
