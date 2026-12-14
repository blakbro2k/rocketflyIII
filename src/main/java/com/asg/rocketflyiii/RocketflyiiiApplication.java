package com.asg.rocketflyiii;

import com.asg.rocketflyiii.config.FireflyProperties;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

@SpringBootApplication
@EnableConfigurationProperties(FireflyProperties.class)
public class RocketflyiiiApplication {

    public static void main(String[] args) {
        if (args.length == 2 && args[0].equals("reset-admin")) {
            com.asg.rocketflyiii.access.AdminRecovery.run(args[1]);
            return;
        }
        SpringApplication.run(RocketflyiiiApplication.class, args);
    }
}
