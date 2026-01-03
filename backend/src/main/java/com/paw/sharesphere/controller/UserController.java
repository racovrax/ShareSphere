package com.paw.sharesphere.controller;

import com.paw.sharesphere.dto.UserDto;
import com.paw.sharesphere.model.User;
import com.paw.sharesphere.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/users")
@RequiredArgsConstructor
@CrossOrigin(origins = "http://localhost:4200", allowCredentials = "true")
public class UserController {

    private final UserRepository userRepository;

    @GetMapping("/search")
    public ResponseEntity<List<UserDto>> searchUsers(@RequestParam String query) {
        String searchTerm = query.toLowerCase();
        
        List<UserDto> users = userRepository.findAll().stream()
                .filter(user -> {
                    String fullName = (user.getFirstName() + " " + user.getLastName()).toLowerCase();
                    return user.getEmail().toLowerCase().contains(searchTerm) ||
                           user.getFirstName().toLowerCase().contains(searchTerm) ||
                           user.getLastName().toLowerCase().contains(searchTerm) ||
                           fullName.contains(searchTerm);
                })
                .map(user -> new UserDto(
                        user.getId(),
                        user.getEmail(),
                        user.getFirstName(),
                        user.getLastName()
                ))
                .toList();
        
        return ResponseEntity.ok(users);
    }

    @GetMapping("/{id}")
    public ResponseEntity<UserDto> getUserById(@PathVariable Long id) {
        User user = userRepository.findById(id)
                .orElseThrow(() -> new RuntimeException("User not found"));
        
        UserDto userDto = new UserDto(
                user.getId(),
                user.getEmail(),
                user.getFirstName(),
                user.getLastName()
        );
        
        return ResponseEntity.ok(userDto);
    }
}
