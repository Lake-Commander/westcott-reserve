// App.js
import React, { useEffect, useState } from "react";
import { View, StyleSheet, TouchableOpacity, Platform } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import * as Notifications from "expo-notifications";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppTheme } from "./hooks/useAppTheme";

import WebLandingScreen from "./screens/webLandingScreen";
import WebDownloadScreen from "./screens/webDownloadScreen";
import WebInfoScreen from "./screens/webInfoScreen";
import AdminPanelScreen from "./screens/adminPanelScreen";
import NotificationsScreen from "./screens/notificationsScreen";
import FeatureGate from "./components/FeatureGate";

import LoadingScreen from "./screens/loadingScreen";
import AuthScreen from "./screens/authScreen";
import ForgotPasswordScreen from "./screens/forgotPasswordScreen";
import LockScreen from "./screens/lockScreen";
import HomeScreen from "./screens/homeScreen";
import CardsScreen from "./screens/cardsScreen";
import HistoryScreen from "./screens/historyScreen";
import TransactionDetailsScreen from "./screens/transactionDetailsScreen";
import ProfileScreen from "./screens/profileScreen";
import PersonalInfoScreen from "./screens/personalInfoScreen";
import PreferencesScreen from "./screens/preferencesScreen";
import AllMenuPopup from "./screens/allMenuPopup";

// Sub Profile Screens
import VerificationScreen from "./screens/verificationScreen";
import SecurityScreen from "./screens/securityScreen";
import MfaSettingsScreen from "./screens/mfaSettingsScreen";
import TransactionFeesScreen from "./screens/transactionFeesScreen";
import NotificationSettingsScreen from "./screens/notificationSettingsScreen";
import ManageBeneficiariesScreen from "./screens/manageBeneficiariesScreen";
import RequestStatementScreen from "./screens/requestStatementScreen";
import DeviceHistoryScreen from "./screens/deviceHistoryScreen";
import ContactUsScreen from "./screens/contactUsScreen";
import TermsConditionsScreen from "./screens/termsConditionsScreen";
import PrivacyPolicyScreen from "./screens/privacyPolicyScreen";
import FaqScreen from "./screens/faqScreen";
import LiveSupportChatScreen from "./screens/liveSupportChatScreen";
import QRTransferScreen from "./screens/qrTransferScreen";
import StocksScreen from "./screens/stocksScreen";
import ComingSoonScreen from "./screens/comingSoonScreen";

// Additional Homepage Feature Screens
import PayBillsScreen from "./screens/payBillsScreen";
import SavingsScreen from "./screens/savingsScreen";
import GlobalAccountsScreen from "./screens/globalAccountsScreen";

import TransferMenuScreen from "./screens/transferMenuScreen";
import TransferUsernameScreen from "./screens/transferUsernameScreen";
import TransferBankScreen from "./screens/transferBankScreen";
import SelectBankScreen from "./screens/selectBankScreen";
import TransferSuccessScreen from "./screens/transferSuccessScreen";

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

if (Platform.OS !== "web") {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

const EmptyCenterScreen = () => null;

// Kept global full-screen gates for features outside of transfers
const CardsScreenWithGate = (props) => (
  <FeatureGate featureKey="cards">
    <CardsScreen {...props} />
  </FeatureGate>
);
const SavingsScreenWithGate = (props) => (
  <FeatureGate featureKey="savings">
    <SavingsScreen {...props} />
  </FeatureGate>
);
const PayBillsScreenWithGate = (props) => (
  <FeatureGate featureKey="bill_payments">
    <PayBillsScreen {...props} />
  </FeatureGate>
);

const MainTabs = () => {
  const [menuVisible, setMenuVisible] = useState(false);
  const insets = useSafeAreaInsets();
  const { theme } = useAppTheme();

  const bottomInset = Math.max(insets.bottom, 12);
  const totalBarHeight = 60 + bottomInset;

  return (
    <>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarStyle: [
            styles.tabBar,
            {
              backgroundColor: theme.cardBg,
              borderTopColor: theme.cardBorder,
              height: totalBarHeight,
              paddingBottom: bottomInset,
            },
          ],
          tabBarActiveTintColor: theme.accent,
          tabBarInactiveTintColor: theme.textMuted,
          tabBarLabelStyle: styles.tabBarLabel,
          tabBarIcon: ({ color, size, focused }) => {
            let iconName;
            if (route.name === "Home") iconName = focused ? "home" : "home-outline";
            else if (route.name === "Cards") iconName = focused ? "card" : "card-outline";
            else if (route.name === "History") iconName = focused ? "receipt" : "receipt-outline";
            else if (route.name === "Profile") iconName = focused ? "person" : "person-outline";

            return <Ionicons name={iconName} size={20} color={color} />;
          },
        })}
      >
        <Tab.Screen name="Home" component={HomeScreen} />
        <Tab.Screen name="Cards" component={CardsScreenWithGate} />

        {/* Center Floating Button */}
        <Tab.Screen
          name="Menu"
          component={EmptyCenterScreen}
          options={{
            tabBarLabel: () => null,
            tabBarButton: () => (
              <TouchableOpacity
                style={[
                  styles.floatingCenterBtn,
                  { bottom: bottomInset + 10, backgroundColor: theme.accent, shadowColor: theme.accent },
                ]}
                onPress={() => setMenuVisible(true)}
                activeOpacity={0.8}
              >
                <View style={[styles.floatingInner, { borderColor: theme.bg }]}>
                  <Ionicons name="sparkles" size={24} color="#FFFFFF" />
                </View>
              </TouchableOpacity>
            ),
          }}
        />

        <Tab.Screen name="History" component={HistoryScreen} />
        <Tab.Screen name="Profile" component={ProfileScreen} />
      </Tab.Navigator>

      <AllMenuPopup visible={menuVisible} onClose={() => setMenuVisible(false)} />
    </>
  );
};

const App = () => {
  const [showAppOnWeb, setShowAppOnWeb] = useState(() =>
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('open') === 'app'
  );
  const webPath =
    Platform.OS === "web" && typeof window !== "undefined"
      ? window.location.pathname.replace(/\/+$/, "") || "/"
      : "/";

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;

    if (!document.querySelector('link[rel="manifest"]')) {
      const manifest = document.createElement('link');
      manifest.rel = 'manifest';
      manifest.href = '/manifest.webmanifest';
      document.head.appendChild(manifest);
    }

    const appleWebApp = document.querySelector('meta[name="apple-mobile-web-app-capable"]');
    if (!appleWebApp) {
      const meta = document.createElement('meta');
      meta.name = 'apple-mobile-web-app-capable';
      meta.content = 'yes';
      document.head.appendChild(meta);
    }
    if (!document.querySelector('link[rel="apple-touch-icon"]')) {
      const icon = document.createElement('link');
      icon.rel = 'apple-touch-icon';
      icon.href = '/app-icon.png';
      document.head.appendChild(icon);
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/service-worker.js').catch((error) => {
        console.warn('Browser push service worker registration failed:', error);
      });
    }
  }, []);

  if (webPath === "/admin") {
    return <AdminPanelScreen />;
  }
  if (webPath === "/download-app" || webPath === "/download") {
    return <WebDownloadScreen />;
  }
  if (["/privacy-policy", "/terms", "/faqs"].includes(webPath)) {
    return <WebInfoScreen />;
  }

  // Serve landing page ONLY on Web platform before launching app console
  if (Platform.OS === 'web' && !showAppOnWeb) {
    return <WebLandingScreen onLaunchApp={() => setShowAppOnWeb(true)} />;
  }

  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false, animation: "none" }} initialRouteName="loading">
        <Stack.Screen name="loading" component={LoadingScreen} />
        <Stack.Screen name="auth" component={AuthScreen} />
        <Stack.Screen name="forgotPassword" component={ForgotPasswordScreen} />
        <Stack.Screen name="lock" component={LockScreen} />
        <Stack.Screen name="home" component={MainTabs} />
        <Stack.Screen name="notifications" component={NotificationsScreen} />
        <Stack.Screen name="transactionDetails" component={TransactionDetailsScreen} />
        <Stack.Screen name="personalInfo" component={PersonalInfoScreen} />
        <Stack.Screen name="preferences" component={PreferencesScreen} />

        {/* Profile Settings Stack */}
        <Stack.Screen name="verification" component={VerificationScreen} />
        <Stack.Screen name="security" component={SecurityScreen} />
        <Stack.Screen name="mfaSettings" component={MfaSettingsScreen} />
        <Stack.Screen name="transactionFees" component={TransactionFeesScreen} />
        <Stack.Screen name="notificationSettings" component={NotificationSettingsScreen} />
        <Stack.Screen name="manageBeneficiaries" component={ManageBeneficiariesScreen} />
        <Stack.Screen name="requestStatement" component={RequestStatementScreen} />
        <Stack.Screen name="deviceHistory" component={DeviceHistoryScreen} />
        <Stack.Screen name="contactUs" component={ContactUsScreen} />
        <Stack.Screen name="termsConditions" component={TermsConditionsScreen} />
        <Stack.Screen name="privacyPolicy" component={PrivacyPolicyScreen} />
        <Stack.Screen name="faq" component={FaqScreen} />
        <Stack.Screen name="liveSupportChat" component={LiveSupportChatScreen} />
        <Stack.Screen name="stock" component={StocksScreen} />
        <Stack.Screen name="stocks" component={StocksScreen} />
        <Stack.Screen name="qrTransfer" component={QRTransferScreen} />
        <Stack.Screen name="comingSoon" component={ComingSoonScreen} />

        {/* Homepage Feature Stack */}
        <Stack.Screen name="payBills" component={PayBillsScreenWithGate} />
        <Stack.Screen name="savings" component={SavingsScreenWithGate} />
        <Stack.Screen name="globalAccounts" component={GlobalAccountsScreen} />

        {/* Transfer Stack - We now load these directly so they can use interceptTap internally */}
        <Stack.Screen name="transferMenu" component={TransferMenuScreen} />
        <Stack.Screen name="transferUsername" component={TransferUsernameScreen} />
        <Stack.Screen name="transferBank" component={TransferBankScreen} />
        <Stack.Screen name="selectBank" component={SelectBankScreen} />
        <Stack.Screen name="transferSuccess" component={TransferSuccessScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
};

export default App;

const styles = StyleSheet.create({
  tabBar: {
    borderTopWidth: 1,
    paddingTop: 8,
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    elevation: 16,
  },
  tabBarLabel: {
    fontSize: 10,
    fontWeight: "600",
    marginTop: 2,
  },
  floatingCenterBtn: {
    position: "absolute",
    alignSelf: "center",
    zIndex: 10,
  },
  floatingInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#7052FF",
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 4,
    elevation: 8,
    shadowColor: "#7052FF",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 6,
  },
});