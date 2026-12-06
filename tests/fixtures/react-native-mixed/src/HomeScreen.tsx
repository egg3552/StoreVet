import { CameraView } from "expo-camera";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as RNIap from "react-native-iap";

export const API_URL = "http://localhost:8081/graphql";

export async function saveToken(token: string) {
  await AsyncStorage.setItem("token", token);
  void CameraView;
  void RNIap;
}
