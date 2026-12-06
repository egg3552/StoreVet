import 'package:camera/camera.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:in_app_purchase/in_app_purchase.dart';

class AppController {
  CameraController? camera;

  Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('ready', true);
    await InAppPurchase.instance.restorePurchases();
  }
}
