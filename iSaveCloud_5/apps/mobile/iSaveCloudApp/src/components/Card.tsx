import { StyleSheet, View } from "react-native";
export function Card({children}:{children:React.ReactNode}){return <View style={styles.card}>{children}</View>}
const styles=StyleSheet.create({card:{backgroundColor:"white",borderRadius:22,padding:16,borderWidth:1,borderColor:"#e2e8f0",shadowColor:"#000",shadowOpacity:.06,shadowRadius:12}});
